import { DEFAULT_PAPERS } from '../../apply'
import type { Skin } from '../../types'
import { Mark } from './art'
import { EditorHeader } from './header'
import { CommandMenu } from './menu'
import { Poster } from './poster'
import { Shelf } from './shelf'
import { FrontScene, Title } from './title'
import { Loading, TabWipe, Wipe } from './wipe'

/** 预告信: black, white and red, cut and torn. */
export const p5: Skin = {
    id: 'p5',
    defaultPaper: DEFAULT_PAPERS.p5,
    darkPanels: true,
    timing: { cover: 260, reveal: 280, tab: 280, menuClose: 150 },
    EditorHeader,
    CommandMenu,
    Shelf,
    FrontScene,
    Title,
    Wipe,
    TabWipe,
    Loading,
    Poster,
    Emblem: Mark,
}
