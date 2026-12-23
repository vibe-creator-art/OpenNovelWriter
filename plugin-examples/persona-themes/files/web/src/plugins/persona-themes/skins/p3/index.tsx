import { DEFAULT_PAPERS } from '../../apply'
import type { Skin } from '../../types'
import { CommandMenu } from './command-menu'
import { EditorHeader } from './editor-header'
import { FrontScene, Title } from './front'
import { Emblem, Loading, Poster, TabWipe, Wipe } from './scenes'
import { Shelf } from './shelf'

export const p3: Skin = {
    id: 'p3',
    defaultPaper: DEFAULT_PAPERS.p3,
    darkPanels: true,
    timing: { cover: 420, reveal: 460, tab: 360, menuClose: 220 },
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
