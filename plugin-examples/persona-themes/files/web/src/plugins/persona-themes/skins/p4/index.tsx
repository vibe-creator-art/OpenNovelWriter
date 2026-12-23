import { DEFAULT_PAPERS } from '../../apply'
import type { Skin } from '../../types'
import { Emblem } from './art'
import { FrontScene, Title } from './front'
import { EditorHeader } from './header'
import { CommandMenu } from './menu'
import { Poster } from './poster'
import { Shelf } from './shelf'
import { Loading, TabWipe, Wipe } from './wipe'

/** 深夜频道: the window is a television, and every place in the app is a channel on it. */
export const p4: Skin = {
    id: 'p4',
    defaultPaper: DEFAULT_PAPERS.p4,
    darkPanels: false,
    timing: { cover: 300, reveal: 320, tab: 320, menuClose: 200 },
    EditorHeader,
    CommandMenu,
    Shelf,
    FrontScene,
    Title,
    Wipe,
    TabWipe,
    Loading,
    Poster,
    Emblem,
}
