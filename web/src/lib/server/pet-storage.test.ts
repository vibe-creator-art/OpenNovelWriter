import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

import { BUILT_IN_PETS } from '@/lib/pets'

import {
    BuiltInPetError,
    deletePet,
    DuplicatePetError,
    installPetFromDirectory,
    InvalidPetPackageError,
    listPets,
} from './pet-storage'

test('installs, lists, and deletes a Codex community pet', async () => {
    const previousDataDir = process.env.OPENNOVELWRITER_DATA_DIR
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'onw-pet-storage-'))
    process.env.OPENNOVELWRITER_DATA_DIR = path.join(root, 'data')
    try {
        const packageDirectory = path.join(root, 'package')
        await fs.mkdir(packageDirectory)
        await Promise.all([
            fs.writeFile(path.join(packageDirectory, 'pet.json'), JSON.stringify({
                id: 'community-pet',
                displayName: 'Community Pet',
                description: 'A community pet.',
                spritesheetPath: 'spritesheet.webp',
                kind: 'person',
            })),
            fs.writeFile(path.join(packageDirectory, 'spritesheet.webp'), createVp8xWebpHeader(1536, 1872)),
        ])

        const installed = await installPetFromDirectory('owner-1', packageDirectory)
        assert.equal(installed.id, 'community-pet')
        assert.equal(installed.builtIn, false)
        assert.deepEqual((await listPets('owner-1')).map((pet) => pet.id), ['xixi', 'luoluo', 'community-pet'])
        await assert.rejects(
            installPetFromDirectory('owner-1', packageDirectory),
            (error: unknown) => error instanceof DuplicatePetError
        )

        await deletePet('owner-1', 'community-pet')
        assert.deepEqual((await listPets('owner-1')).map((pet) => pet.id), ['xixi', 'luoluo'])
        await assert.rejects(
            deletePet('owner-1', 'xixi'),
            (error: unknown) => error instanceof BuiltInPetError
        )
        await assert.rejects(
            deletePet('owner-1', 'luoluo'),
            (error: unknown) => error instanceof BuiltInPetError
        )
    } finally {
        if (previousDataDir === undefined) delete process.env.OPENNOVELWRITER_DATA_DIR
        else process.env.OPENNOVELWRITER_DATA_DIR = previousDataDir
        await fs.rm(root, { recursive: true, force: true })
    }
})

test('rejects a spritesheet with the wrong dimensions', async () => {
    const previousDataDir = process.env.OPENNOVELWRITER_DATA_DIR
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'onw-pet-storage-'))
    process.env.OPENNOVELWRITER_DATA_DIR = path.join(root, 'data')
    try {
        const packageDirectory = path.join(root, 'package')
        await fs.mkdir(packageDirectory)
        await Promise.all([
            fs.writeFile(path.join(packageDirectory, 'pet.json'), JSON.stringify({
                id: 'bad-size',
                displayName: 'Bad Size',
                description: 'Invalid dimensions.',
                spritesheetPath: 'spritesheet.webp',
            })),
            fs.writeFile(path.join(packageDirectory, 'spritesheet.webp'), createVp8xWebpHeader(512, 512)),
        ])
        await assert.rejects(
            installPetFromDirectory('owner-1', packageDirectory),
            (error: unknown) => error instanceof InvalidPetPackageError
        )
    } finally {
        if (previousDataDir === undefined) delete process.env.OPENNOVELWRITER_DATA_DIR
        else process.env.OPENNOVELWRITER_DATA_DIR = previousDataDir
        await fs.rm(root, { recursive: true, force: true })
    }
})

test('replaces an installed pet only when asked, with a new sprite version', async () => {
    await withPetData(async (root) => {
        const packageDirectory = await writePackage(root, 'mine', createVp8xWebpHeader(1536, 1872))
        const first = await installPetFromDirectory('owner-1', packageDirectory)
        assert.match(first.spriteUrl, /^\/api\/pets\/mine\/spritesheet\?v=\d+$/)

        await assert.rejects(
            installPetFromDirectory('owner-1', packageDirectory),
            (error: unknown) => error instanceof DuplicatePetError && /replace: true/.test(error.message)
        )

        await fs.writeFile(path.join(packageDirectory, 'pet.json'), JSON.stringify({
            id: 'mine',
            displayName: 'Mine Again',
            description: 'Fixed rows.',
            spritesheetPath: 'spritesheet.webp',
        }))
        const stored = path.join(root, 'data', 'pets', 'owner-1', 'mine', 'spritesheet.webp')
        const old = new Date(Date.now() - 60_000)
        await fs.utimes(stored, old, old)
        const firstVersion = Number((await listPets('owner-1')).find((pet) => pet.id === 'mine')?.spriteUrl.split('v=')[1])
        const replaced = await installPetFromDirectory('owner-1', packageDirectory, { replace: true })
        assert.equal(replaced.displayName, 'Mine Again')
        assert.ok(Number(replaced.spriteUrl.split('v=')[1]) > firstVersion)
        assert.deepEqual((await listPets('owner-1')).map((pet) => pet.displayName), ['西西', '洛洛', 'Mine Again'])
        assert.deepEqual((await fs.readdir(path.join(root, 'data', 'pets', 'owner-1'))).sort(), ['mine'])

        await assert.rejects(
            installPetFromDirectory('owner-1', await writePackage(root, 'xixi', createVp8xWebpHeader(1536, 1872)), { replace: true }),
            (error: unknown) => error instanceof BuiltInPetError
        )
    })
})

test('stores 9- and 11-row spritesheets at 1× or 2× as they come, with their version', async () => {
    await withPetData(async (root) => {
        const cases = [
            { id: 'v1', version: undefined, width: 1536, height: 1872 },
            { id: 'v1-2x', version: 1, width: 3072, height: 3744 },
            { id: 'v2', version: 2, width: 1536, height: 2288 },
            { id: 'v2-2x', version: 2, width: 3072, height: 4576 },
        ]
        for (const { id, version, width, height } of cases) {
            const sheet = createVp8xWebpHeader(width, height)
            const installed = await installPetFromDirectory('owner-1', await writePackage(root, id, sheet, { spriteVersionNumber: version }))
            assert.equal(installed.spriteVersionNumber, version ?? 1)
            const directory = path.join(root, 'data', 'pets', 'owner-1', id)
            assert.deepEqual(await fs.readFile(path.join(directory, 'spritesheet.webp')), sheet)
            const manifest = JSON.parse(await fs.readFile(path.join(directory, 'pet.json'), 'utf8'))
            assert.equal(manifest.spriteVersionNumber, version === 2 ? 2 : undefined)
        }
        assert.deepEqual(
            (await listPets('owner-1')).filter((pet) => !pet.builtIn).map((pet) => [pet.id, pet.spriteVersionNumber]),
            [['v1', 1], ['v1-2x', 1], ['v2', 2], ['v2-2x', 2]],
        )
    })
})

test('rejects a spritesheet whose size does not match its version', async () => {
    await withPetData(async (root) => {
        const cases = [
            { id: 'tall-v1', version: undefined, width: 1536, height: 2288, message: /9 rows.*"spriteVersionNumber": 2/ },
            { id: 'short-v2', version: 2, width: 1536, height: 1872, message: /11 rows and must be 1536×2288 or 3072×4576/ },
            { id: 'mixed-scale', version: 2, width: 3072, height: 2288, message: /this one is 3072×2288/ },
            { id: 'v3', version: 3, width: 1536, height: 2288, message: /spriteVersionNumber must be 1 or 2/ },
        ]
        for (const { id, version, width, height, message } of cases) {
            await assert.rejects(
                installPetFromDirectory('owner-1', await writePackage(root, id, createVp8xWebpHeader(width, height), { spriteVersionNumber: version })),
                (error: unknown) => error instanceof InvalidPetPackageError && message.test(error.message),
            )
        }
    })
})

test('each built-in pet in public/pets is a package storage accepts, as BUILT_IN_PETS describes it', async () => {
    await withPetData(async (root) => {
        for (const pet of BUILT_IN_PETS) {
            assert.equal(pet.spriteUrl, `/pets/${pet.id}/${pet.spritesheetPath}`)
            const directory = path.join(process.cwd(), 'public', 'pets', pet.id)
            assert.deepEqual((await fs.readdir(directory)).sort(), ['pet.json', pet.spritesheetPath].sort())
            // Installed under another id, the package goes through every check an author's pet does,
            // the spritesheet's size for its version included.
            const copy = path.join(root, `built-in-${pet.id}`)
            await fs.cp(directory, copy, { recursive: true })
            const manifest = JSON.parse(await fs.readFile(path.join(copy, 'pet.json'), 'utf8'))
            await fs.writeFile(path.join(copy, 'pet.json'), JSON.stringify({ ...manifest, id: `${pet.id}-copy` }))
            const installed = await installPetFromDirectory('owner-1', copy)
            assert.deepEqual({ ...installed, id: pet.id, builtIn: true, spriteUrl: pet.spriteUrl }, pet)
        }
    })
})

async function writePackage(root: string, id: string, spritesheet: Buffer, fields: Record<string, unknown> = {}) {
    const directory = path.join(root, `package-${id}`)
    await fs.mkdir(directory, { recursive: true })
    await fs.writeFile(path.join(directory, 'pet.json'), JSON.stringify({ id, displayName: id, description: 'A pet.', spritesheetPath: 'spritesheet.webp', ...fields }))
    await fs.writeFile(path.join(directory, 'spritesheet.webp'), spritesheet)
    return directory
}

async function withPetData(run: (root: string) => Promise<void>) {
    const previousDataDir = process.env.OPENNOVELWRITER_DATA_DIR
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'onw-pet-storage-'))
    process.env.OPENNOVELWRITER_DATA_DIR = path.join(root, 'data')
    try {
        await run(root)
    } finally {
        if (previousDataDir === undefined) delete process.env.OPENNOVELWRITER_DATA_DIR
        else process.env.OPENNOVELWRITER_DATA_DIR = previousDataDir
        await fs.rm(root, { recursive: true, force: true })
    }
}

function createVp8xWebpHeader(width: number, height: number) {
    const bytes = Buffer.alloc(30)
    bytes.write('RIFF', 0, 'ascii')
    bytes.writeUInt32LE(22, 4)
    bytes.write('WEBP', 8, 'ascii')
    bytes.write('VP8X', 12, 'ascii')
    bytes.writeUInt32LE(10, 16)
    writeUInt24LE(bytes, 24, width - 1)
    writeUInt24LE(bytes, 27, height - 1)
    return bytes
}

function writeUInt24LE(bytes: Buffer, offset: number, value: number) {
    bytes[offset] = value & 0xff
    bytes[offset + 1] = (value >>> 8) & 0xff
    bytes[offset + 2] = (value >>> 16) & 0xff
}
