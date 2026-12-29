import { useId, useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useSurface } from '../media/viewer-surface'
import { X } from 'lucide-react'
import { controller, useUi } from '../app/ui'
import { useShortcut } from '../app/shortcuts'
import { tr } from '../../../shared/i18n'

const focusable = 'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), [tabindex]:not([tabindex="-1"])'

function LayerFrame({ top, dismissible, keepOnOutsideClick, onDismiss, children }: { top: boolean; dismissible: boolean; keepOnOutsideClick?: boolean | (() => boolean); onDismiss(): void; children: ReactNode }) {
  const frame = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const element = frame.current
    if (element && !element.contains(document.activeElement)) {
      const target = element.querySelector<HTMLElement>('[data-autofocus]') ?? element.querySelector<HTMLElement>('input:not(:disabled), textarea:not(:disabled)') ?? element.querySelector<HTMLElement>(focusable)
      target?.focus({ preventScroll: true })
    }
    return () => { if (previous?.isConnected) previous.focus({ preventScroll: true }) }
  }, [])
  const trap = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'Tab' || !frame.current) return
    const items = [...frame.current.querySelectorAll<HTMLElement>(focusable)].filter(item => item.getClientRects().length)
    if (!items.length) { event.preventDefault(); return }
    const first = items[0]!, last = items[items.length - 1]!
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
  }
  return <div ref={frame} className="layer" inert={!top} onKeyDown={trap}
    onMouseDown={event => { if (top && dismissible && event.target === event.currentTarget && !(typeof keepOnOutsideClick === 'function' ? keepOnOutsideClick() : keepOnOutsideClick)) onDismiss() }}>{children}</div>
}

// Ui::LayerManager: boxes stack above the window; Esc closes the top one.
export function LayerHost() {
  const layers = useUi(state => state.layers)
  useShortcut(100, command => {
    if (!layers.length) return false
    if (command === 'back') controller.closeTopLayer()
    return true
  })
  return <>{layers.map((layer, index) => <LayerFrame key={layer.id} top={index === layers.length - 1} dismissible={layer.dismissible} keepOnOutsideClick={layer.keepOnOutsideClick} onDismiss={() => controller.closeLayer(layer.id)}>
    {layer.render(() => controller.closeLayer(layer.id))}
  </LayerFrame>)}</>
}

// actions: buttons in the title row before the close button (tdesktop GenericBox::addTopButton).
// words (#898): the id of the box's own words. The box is called by its title and read with them; with no title they are its name.
export function Box({ title, words, children, buttons, width = 380, onClose, className, actions }: { title?: ReactNode; words?: string; children?: ReactNode; buttons?: ReactNode; width?: number; onClose?(): void; className?: string; actions?: ReactNode }) {
  const id = useId()
  return <section className={`box${className ? ` ${className}` : ''}`} role="dialog" aria-modal="true" aria-labelledby={title ? id : words} aria-describedby={title ? words : undefined} style={{ width }}>
    {(title || onClose) && <header className="box-title">{title && <h2 id={id}>{title}</h2>}{actions}{onClose && <button className="icon-button small" aria-label={tr('닫기')} onClick={onClose}><X size={18} /></button>}</header>}
    <div className="box-content">{children}</div>
    {buttons && <footer className="box-buttons">{buttons}</footer>}
  </section>
}

let boxesWithWords = 0
const wordsId = (): string => `box-words-${++boxesWithWords}`
// Confirmation is reserved for destructive or irreversible actions.
// overLock: the lock screen's own box (ui.ts showLayer) — every other one answers «no» while the app is locked.
export function confirmBox(options: { title?: string; text: ReactNode; confirm?: string; cancel?: string; danger?: boolean; overLock?: boolean; other?: { label: string; run(): void }; signal?: AbortSignal }): Promise<boolean> {
  return new Promise(resolve => {
    let settled = false
    const settle = (value: boolean): void => { if (!settled) { settled = true; resolve(value) } }
    const words = wordsId()
    let shut = (): void => {}
    // Taken back by what asked: closed as «취소» does.
    options.signal?.addEventListener('abort', () => { settle(false); shut() }, { once: true })
    controller.showLayer(close => { shut = close; return <Box title={options.title} words={words} width={360} buttons={<>
      {options.other && <button className="button flat" onClick={() => { settle(false); close(); options.other!.run() }}>{options.other.label}</button>}
      <button className="button flat" onClick={() => { settle(false); close() }}>{options.cancel ?? tr('취소')}</button>
      <button className={`button flat${options.danger ? ' danger' : ''}`} data-autofocus onClick={() => { settle(true); close() }}>{options.confirm ?? tr('확인')}</button>
    </>}><p className="box-text" id={words}>{options.text}</p></Box> }, { onClose: () => settle(false), overLock: options.overLock })
  })
}

// tdesktop Ui::MakeInformBox: words and one button.
export function informBox(options: { title?: string; text: string }): void {
  const words = wordsId()
  controller.showLayer(close => <Box title={options.title} words={words} width={360} buttons={<button className="button flat" data-autofocus onClick={close}>{tr('확인')}</button>}>
    <p className="box-text" id={words}>{options.text}</p></Box>)
}

export function ToastHost() {
  const toasts = useUi(state => state.toasts)
  return createPortal(<div className="toasts" aria-live="polite">{toasts.map(toast => <div key={toast.id} className={`toast ${toast.tone}`} role={toast.tone === 'error' ? 'alert' : 'status'}>
    <span>{toast.text}</span>
    {toast.action && <button onClick={() => { toast.action!.run(); controller.dismissToast(toast.id) }}>{toast.action.label}</button>}
  </div>)}</div>, useSurface())
}
