// A layer, a menu or the emoji panel open over the chat: no swipe and no drag begins (as Telegram's panels above the chat take the events). The panel of a message
// field stays in the page once it was opened — closed it is hidden and takes nothing (entity-panel.tsx).
export const overlaid = (): boolean => Boolean(document.querySelector('.layer, .popup-menu, .entity-panel:not(.closed)'))
