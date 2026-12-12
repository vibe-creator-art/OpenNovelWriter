/** The pages that show the front scene (HomeScene): the routes under app/(front). */
export const FRONT_PATHS = ['/', '/login', '/register', '/forgot-password']

/**
 * Set on <html> before a front page's first paint (the script in the root
 * layout), so the window is already dark while the app loads. HomeScene clears
 * it once the scene is up.
 */
export const FRONT_LOADING_ATTRIBUTE = 'data-front-loading'
