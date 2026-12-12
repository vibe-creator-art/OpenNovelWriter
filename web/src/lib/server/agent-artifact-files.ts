import { constants } from 'fs'
import fs from 'fs/promises'
import path from 'path'

/** A free name for a new file in `directory`: the requested one, then `name-2.ext`, `name-3.ext`, … */
export async function findAvailableArtifactPath(directory: string, requestedName: string) {
    const extension = path.extname(requestedName)
    const stem = path.basename(requestedName, extension)
    for (let suffix = 1; suffix <= 1000; suffix += 1) {
        const fileName = suffix === 1 ? requestedName : `${stem}-${suffix}${extension}`
        const filePath = path.join(directory, fileName)
        try {
            await fs.access(filePath)
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { fileName, filePath }
            throw error
        }
    }
    throw new Error('Could not allocate an artifact file name.')
}

/**
 * Copy the images the author attached to a message into the session's artifacts/, in order, so tools
 * that take image files (generate_images, skill scripts) can use them; the model sees them inline too.
 * Returns the new file names, relative to artifacts/.
 */
export async function copyAttachedImagesToArtifacts(artifactsPath: string, imagePaths: string[]) {
    if (imagePaths.length === 0) return []
    await fs.mkdir(artifactsPath, { recursive: true })
    const fileNames: string[] = []
    for (const imagePath of imagePaths) {
        const target = await findAvailableArtifactPath(artifactsPath, `attached-image${path.extname(imagePath).toLowerCase()}`)
        await fs.copyFile(imagePath, target.filePath, constants.COPYFILE_EXCL)
        fileNames.push(target.fileName)
    }
    return fileNames
}
