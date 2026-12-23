import type { Skin, SkinId } from '../types'
import { p3 } from './p3'
import { p4 } from './p4'
import { p5 } from './p5'

export const SKINS: Record<SkinId, Skin> = { p3, p4, p5 }
