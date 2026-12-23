import type { Paper, SkinId } from './types'

// Puts a theme on <html>. Nothing here reads a store, so lib/app-theme can call it too.

export const PERSONA_STORAGE_KEY = 'onw-plugin-persona-themes'

/** The paper each theme starts on: P3 is a night at sea, P4 and P5 are read in the light. */
export const DEFAULT_PAPERS: Record<SkinId, Paper> = { p3: 'dark', p4: 'light', p5: 'light' }

/** The app's own light and dark follow the paper, so everything built for them keeps working. */
export function applyPersona(skin: SkinId, paper: Paper) {
    const root = document.documentElement
    root.dataset.persona = skin
    root.dataset.personaPaper = paper
    root.dataset.colorTheme = paper
    root.classList.toggle('dark', paper === 'dark')
}

export function removePersona() {
    delete document.documentElement.dataset.persona
    delete document.documentElement.dataset.personaPaper
}

/** Called after the app has put its own colour theme on: a persona theme has the last word. */
export function keepPersona() {
    const { persona, personaPaper } = document.documentElement.dataset
    if (persona) applyPersona(persona as SkinId, personaPaper === 'dark' ? 'dark' : 'light')
}

/** Runs in <head>, before the first paint. */
export const personaBootScript = `
(() => {
  try {
    const state = JSON.parse(localStorage.getItem(${JSON.stringify(PERSONA_STORAGE_KEY)}) || 'null')?.state;
    const papers = ${JSON.stringify(DEFAULT_PAPERS)};
    const skin = state?.skin;
    if (!Object.hasOwn(papers, skin)) return;
    const chosen = state.papers?.[skin];
    const paper = chosen === 'light' || chosen === 'dark' ? chosen : papers[skin];
    const root = document.documentElement;
    root.dataset.persona = skin;
    root.dataset.personaPaper = paper;
    root.dataset.colorTheme = paper;
    root.classList.toggle('dark', paper === 'dark');
  } catch {}
})();
`
