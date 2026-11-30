import { homedir } from 'node:os'
import { join } from 'node:path'

/** Where the phone app keeps its own files (settings, paired phones, log). Never inside the project. */
export function dataPaths(home = homedir()) {
  const dir = join(home, '.vibeedit')
  return { dir, config: join(dir, 'config.json'), phones: join(dir, 'phones.json'), log: join(dir, 'edit.log'), pairPage: join(dir, 'pair.html') }
}
