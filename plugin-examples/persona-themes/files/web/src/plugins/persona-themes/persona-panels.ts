import { SKINS } from './skins'
import type { SkinId } from './types'

/** For the editor's side panels: some themes keep them dark whatever the paper is. */
export function personaPanelClass(skin: SkinId | null) {
    return skin && SKINS[skin].darkPanels ? 'dark pt-panel' : skin ? 'pt-panel' : undefined
}
