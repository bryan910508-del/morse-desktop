import { fileNameEnds } from '../../../shared/file-name'

// P2 gaps-84 F4 (history_view_document.cpp:1057-1063): the name's end with its extension stays in view; the part before it
// gives way with «…». The whole name is its title.
export function FileName({ name }: { name: string }) {
  const [head, tail] = fileNameEnds(name)
  return <strong className="file-name" title={name}><span className="file-name-head">{head}</span><span className="file-name-tail">{tail}</span></strong>
}
