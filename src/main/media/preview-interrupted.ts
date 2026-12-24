import { AuthenticationFailure } from '../auth/contracts'
import { MorseCallableFailure } from '../network/morse-callable'
import { ReadFailure } from '../network/firestore-values'
import { GrantedReadFailure } from '../network/granted-storage-read'
import { interruptedStatus, RangeInterrupted } from '../network/range-retry'
import { MediaFailure, MediaInterrupted } from './download-media'

// #515 (user 12-21: «텔레그램은 보이는 사진이 자동으로 받아지는데 우리는 왜 눌러야 하나»): a picture whose line dropped was put with the ones
// the server refused, and waited for a press. In tdesktop only an answered error marks a file Failed
// (download_manager_mtproto.cpp partFailed → cancelOnFail, data_cloud_file.cpp:297-298); one whose line dropped keeps loading.
export class PreviewInterrupted extends Error {}

// Not made, no answer, or an answer that says «later»: worth asking again. A refusal, a missing object, a size over the limit,
// what is no picture, a load stopped by the person and a message gone are not.
export function lineFailure(error: unknown): boolean {
  if (error instanceof MediaInterrupted || error instanceof RangeInterrupted) return true
  if (error instanceof MediaFailure || error instanceof GrantedReadFailure) return interruptedStatus(error.status)
  if (error instanceof ReadFailure) return error.code === 'network'
  if (error instanceof AuthenticationFailure) return error.code === 'network' || error.code === 'app-proof'
  if (error instanceof MorseCallableFailure) return error.delivery !== 'answered' || error.status === 'UNAVAILABLE'
  // fetch itself: «fetch failed», «terminated».
  return error instanceof TypeError
}
