/** Image APIs with their own request fields, outside the pi-image-gen catalog. */
export const otherImageModels = [
    {
        matches: (id: string) => /(^|\/)agnes-image-/i.test(id),
        properties: {
            size: { type: 'string', enum: ['1K', '2K', '3K', '4K'], description: 'Resolution tier. Defaults to 1K.' },
            ratio: { type: 'string', enum: ['1:1', '3:4', '4:3', '16:9', '9:16', '2:3', '3:2', '21:9'], description: 'Aspect ratio. Defaults to 1:1.' },
        },
        request(model: string, prompt: string, options: Record<string, unknown>, images: string[]) {
            return {
                path: '/images/generations',
                body: {
                    model, prompt, size: options.size ?? '1K', ratio: options.ratio ?? '1:1',
                    ...(images.length ? { extra_body: { image: images, response_format: 'b64_json' } } : { return_base64: true }),
                },
            }
        },
    },
]

export function otherImageModel(id: string) {
    return otherImageModels.find((model) => model.matches(id))
}
