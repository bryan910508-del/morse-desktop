// D16 (handoff/ask-user-d16-download-path.md): tdesktop's «Ask download path for every file» and «Download path»
// (core_settings.h _askDownloadPath · settings_advanced.cpp BuildDataStorageSection · boxes/download_path_box.cpp).
// The default — whether to ask when nothing was chosen — is the user's (12-03 16:1x, through the review: (나)): not asked,
// into the chosen folder (the download folder until one is chosen), as tdesktop's _askDownloadPath = false.
export const askDownloadDefault = false
export function downloadAsk(choice: boolean | null | undefined): boolean { return typeof choice === 'boolean' ? choice : askDownloadDefault }
// Saved without asking, a name already in the folder takes « (1)», « (2)» … before its extension.
export function uniqueDownloadName(name: string, taken: (name: string) => boolean): string {
  if (!taken(name)) return name
  const dot = name.lastIndexOf('.'), stem = dot > 0 ? name.slice(0, dot) : name, extension = dot > 0 ? name.slice(dot) : ''
  for (let index = 1; index < 10000; index++) {
    const candidate = `${stem} (${index})${extension}`
    if (!taken(candidate)) return candidate
  }
  return `${stem} (${Date.now()})${extension}`
}
