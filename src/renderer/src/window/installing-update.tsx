import { tr } from '../../../shared/i18n'

// #506 (user 12-21: an installation was called off because the app, gone with no word, was opened again by hand): while the app
// closes to install its update the window says what goes on and that it comes back by itself. It covers whatever was open.
export function InstallingUpdate() {
  return <div className="installing-update" role="alert">
    <img src="/morse.png" alt="" className="intro-logo" />
    <h1>{tr('업데이트를 설치하고 있어요')}</h1>
    <p>{tr('끝나면 저절로 다시 열려요. 직접 열지 않아도 돼요.')}</p>
  </div>
}
