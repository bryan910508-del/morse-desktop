import { tr } from '../../../shared/i18n'

// Backlog #423 (contracts/secret-chat-look.md, decided by the user 12-19 18:10): a secret chat's lock, right of its name in the three
// apps — our own drawing, 9 × 12 beside a name of the body size (it grows with the name: ui.css .secret-lock), a keyhole in its body,
// left out on a screen under 1.5 times, where it is only a blur (ui.css).
const body = 'M4 14.5V9.5a9.5 9.5 0 0 1 19 0v5h.2A3.8 3.8 0 0 1 27 18.3v13.9A3.8 3.8 0 0 1 23.2 36H3.8A3.8 3.8 0 0 1 0 32.2V18.3A3.8 3.8 0 0 1 3.8 14.5zm4 0h11V9.5a5.5 5.5 0 0 0-11 0z'
const keyhole = 'M13.5 19.2a3.1 3.1 0 0 1 1.5 5.8v4.2a1.5 1.5 0 0 1-3 0v-4.2a3.1 3.1 0 0 1 1.5-5.8z'
export function SecretLock() {
  return <svg className="secret-lock" viewBox="0 0 27 36" role="img" aria-label={tr('비밀 대화')}>
    <path className="holed" fill="currentColor" fillRule="evenodd" d={body + keyhole} />
    <path className="plain" fill="currentColor" fillRule="evenodd" d={body} />
  </svg>
}
