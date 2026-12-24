import { tr } from '../../../shared/i18n'
import { errorText } from './format'

// #465: a picked photo that did not get there after all is kept while the person is asked; «다시 시도» goes on with the same one
// from where the server has it, and leaving it puts it away. One that may have been put on already (`kept` false) is not tried
// again: its own words are said. True: it is done.
export async function tryKept(work: () => Promise<void>, kept: () => Promise<boolean>, ask: (message: string) => Promise<boolean>, leave: () => Promise<void>): Promise<boolean> {
  while (true) {
    try { await work(); return true }
    catch (error) {
      if (!await kept()) throw error
      if (!await ask(errorText(error, tr('사진 작업을 완료하지 못했습니다.')))) { await leave(); return false }
    }
  }
}
