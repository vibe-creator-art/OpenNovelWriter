/**
 * Which brand a model belongs to, for its icon. Icons come from `@lobehub/icons-static-svg`; this
 * table is maintained by hand. Brands are model families (Claude, Qwen, Kimi), not services, so a
 * model looks the same on every connection that serves it.
 */

import type { AgentConnectionType } from '@/lib/agent-models'

/**
 * `icon` is the file name in `@lobehub/icons-static-svg/icons`, without `.svg`. A `-color` file keeps
 * its own colours; any other file is a mono shape drawn in the text colour. Some brands use the mono
 * file although a colour one exists: Kimi, Yi, LongCat, AWS and Cerebras paint parts in
 * `currentColor`, which an image draws black even in the dark theme; Voyage is too dark for the dark
 * theme, Gemma and Kwaipilot too pale for the light one; AionLabs' colour file is 73 KB.
 */
const MODEL_BRANDS = {
    openai: { name: 'OpenAI', icon: 'openai' },
    dalle: { name: 'DALL·E', icon: 'dalle-color' },
    sora: { name: 'Sora', icon: 'sora-color' },
    claude: { name: 'Claude', icon: 'claude-color' },
    gemini: { name: 'Gemini', icon: 'gemini-color' },
    nanobanana: { name: 'Nano Banana', icon: 'nanobanana-color' },
    gemma: { name: 'Gemma', icon: 'gemma' },
    palm: { name: 'PaLM', icon: 'palm-color' },
    google: { name: 'Google', icon: 'google-color' },
    deepseek: { name: 'DeepSeek', icon: 'deepseek-color' },
    meta: { name: 'Meta', icon: 'meta-color' },
    muse: { name: 'Muse', icon: 'muse-color' },
    mistral: { name: 'Mistral', icon: 'mistral-color' },
    microsoft: { name: 'Microsoft', icon: 'microsoft-color' },
    nvidia: { name: 'NVIDIA', icon: 'nvidia-color' },
    nousresearch: { name: 'Nous Research', icon: 'nousresearch' },
    cohere: { name: 'Cohere', icon: 'cohere-color' },
    aya: { name: 'Aya', icon: 'aya-color' },
    ai21: { name: 'AI21', icon: 'ai21' },
    perplexity: { name: 'Perplexity', icon: 'perplexity-color' },
    grok: { name: 'Grok', icon: 'grok' },
    qwen: { name: 'Qwen', icon: 'qwen-color' },
    zhipu: { name: 'GLM', icon: 'zhipu-color' },
    glmv: { name: 'GLM-V', icon: 'glmv-color' },
    chatglm: { name: 'ChatGLM', icon: 'chatglm-color' },
    codegeex: { name: 'CodeGeeX', icon: 'codegeex-color' },
    cogview: { name: 'CogView', icon: 'cogview-color' },
    cogvideo: { name: 'CogVideo', icon: 'cogvideo-color' },
    kimi: { name: 'Kimi', icon: 'kimi' },
    minimax: { name: 'MiniMax', icon: 'minimax-color' },
    hailuo: { name: 'Hailuo', icon: 'hailuo-color' },
    doubao: { name: 'Doubao', icon: 'doubao-color' },
    jimeng: { name: 'Jimeng', icon: 'jimeng-color' },
    bytedance: { name: 'ByteDance', icon: 'bytedance-color' },
    hunyuan: { name: 'Hunyuan', icon: 'hunyuan-color' },
    wenxin: { name: 'ERNIE', icon: 'wenxin-color' },
    baidu: { name: 'Baidu', icon: 'baidu-color' },
    stepfun: { name: 'StepFun', icon: 'stepfun-color' },
    baichuan: { name: 'Baichuan', icon: 'baichuan-color' },
    internlm: { name: 'InternLM', icon: 'internlm-color' },
    yi: { name: 'Yi', icon: 'yi' },
    xiaomimimo: { name: 'Xiaomi MiMo', icon: 'xiaomimimo' },
    longcat: { name: 'LongCat', icon: 'longcat' },
    ling: { name: 'Ling', icon: 'ling-color' },
    sensenova: { name: 'SenseNova', icon: 'sensenova-color' },
    infinigence: { name: 'Megrez', icon: 'infinigence-color' },
    kwaipilot: { name: 'Kwaipilot', icon: 'kwaipilot' },
    kwaikat: { name: 'KAT', icon: 'kwaikat' },
    kling: { name: 'Kling', icon: 'kling-color' },
    kolors: { name: 'Kolors', icon: 'kolors-color' },
    nova: { name: 'Amazon Nova', icon: 'nova-color' },
    aws: { name: 'Amazon', icon: 'aws' },
    ibm: { name: 'IBM Granite', icon: 'ibm' },
    arcee: { name: 'Arcee', icon: 'arcee-color' },
    upstage: { name: 'Upstage', icon: 'upstage-color' },
    voyage: { name: 'Voyage', icon: 'voyage' },
    jina: { name: 'Jina', icon: 'jina' },
    baai: { name: 'BAAI', icon: 'baai' },
    deepcogito: { name: 'Deep Cogito', icon: 'deepcogito-color' },
    inception: { name: 'Inception', icon: 'inception' },
    relace: { name: 'Relace', icon: 'relace' },
    liquid: { name: 'Liquid', icon: 'liquid' },
    ai2: { name: 'Ai2', icon: 'ai2-color' },
    dbrx: { name: 'Databricks', icon: 'dbrx-color' },
    inflection: { name: 'Inflection', icon: 'inflection' },
    cerebras: { name: 'Cerebras', icon: 'cerebras' },
    huggingface: { name: 'Hugging Face', icon: 'huggingface-color' },
    dolphin: { name: 'Dolphin', icon: 'dolphin' },
    elevenlabs: { name: 'ElevenLabs', icon: 'elevenlabs' },
    aionlabs: { name: 'AionLabs', icon: 'aionlabs' },
    flux: { name: 'FLUX', icon: 'flux' },
    stability: { name: 'Stability AI', icon: 'stability-color' },
    ideogram: { name: 'Ideogram', icon: 'ideogram' },
    recraft: { name: 'Recraft', icon: 'recraft' },
    runway: { name: 'Runway', icon: 'runway' },
    suno: { name: 'Suno', icon: 'suno' },
    happyhorse: { name: 'HappyHorse', icon: 'happyhorse' },
    sakana: { name: 'Sakana AI', icon: 'sakana-color' },
    dotsstudio: { name: 'dots', icon: 'dotsstudio' },
    pixverse: { name: 'PixVerse', icon: 'pixverse-color' },
    agnesai: { name: 'Agnes AI', icon: 'agnesai' },
    reka: { name: 'Reka', icon: 'reka' },
    poolside: { name: 'Poolside', icon: 'poolside-color' },
    perceptron: { name: 'Perceptron', icon: 'perceptron' },
    reflection: { name: 'Reflection AI', icon: 'reflection' },
    fireworks: { name: 'Fireworks', icon: 'fireworks-color' },
    openrouter: { name: 'OpenRouter', icon: 'openrouter' },
    opencode: { name: 'OpenCode', icon: 'opencode' },
} as const satisfies Record<string, { name: string; icon: string }>

export type ModelBrandId = keyof typeof MODEL_BRANDS
/** Every icon file the table uses; the icon component imports exactly these. */
export type ModelBrandIcon = (typeof MODEL_BRANDS)[ModelBrandId]['icon']

export type ModelBrand = {
    id: ModelBrandId
    name: string
    icon: ModelBrandIcon
    /** The icon keeps its own colours; otherwise it is a mono shape in the text colour. */
    color: boolean
}

/** Start of a word in an id: names after it only count as whole words, so `sora` does not match `pandora`. */
const B = String.raw`(?:^|[/._-])`

/**
 * Tested in order against the lower-cased id, vendor prefix included (`google/gemini-3.8-flash`,
 * `Pro/deepseek-ai/DeepSeek-V3.2`). The first match wins.
 */
const MODEL_BRAND_RULES: ReadonlyArray<readonly [RegExp, ModelBrandId]> = [
    // Fine-tunes also name their base model (`hermes-3-llama-3.1`), so their makers come first.
    [/hermes|nousresearch/, 'nousresearch'],
    [/dolphin/, 'dolphin'],
    [/nemotron|nvidia/, 'nvidia'],
    [/cogito/, 'deepcogito'],
    [/arcee|trinity|virtuoso|spotlight|coder-large/, 'arcee'],
    [new RegExp(String.raw`perplexity|${B}(?:sonar|pplx)(?:[-_.]|$)`), 'perplexity'],
    [/allenai|olmo|tulu/, 'ai2'],
    [new RegExp(String.raw`microsoft|wizardlm|${B}(?:phi-?\d|orca|mai-)`), 'microsoft'],

    [/dall-?e/, 'dalle'],
    [new RegExp(String.raw`${B}sora(?:[-_.\d]|$)`), 'sora'],
    [new RegExp(String.raw`gpt|openai|codex|whisper|davinci|babbage|text-embedding-(?:3|ada)|${B}o[1-9](?:[-_.]|$)|^tts-1`), 'openai'],
    [/claude|anthropic/, 'claude'],
    [/nano-?banana/, 'nanobanana'],
    [/gemma/, 'gemma'],
    [new RegExp(String.raw`${B}palm-?\d|-bison`), 'palm'],
    [new RegExp(String.raw`gemini|imagen|lyria|learnlm|${B}veo-?\d`), 'gemini'],
    [/google\/|text-(?:multilingual-)?embedding-00\d/, 'google'],

    [/deepseek/, 'deepseek'],
    [new RegExp(String.raw`${B}muse-`), 'muse'],
    [new RegExp(String.raw`llama|${B}meta[-./]`), 'meta'],
    [/mistral|mixtral|pixtral|codestral|ministral|devstral|magistral|voxtral/, 'mistral'],
    [new RegExp(String.raw`${B}aya(?:[-_.]|$)`), 'aya'],
    [new RegExp(String.raw`cohere|command-?[ar]|c4ai|${B}north-`), 'cohere'],
    [new RegExp(String.raw`jamba|ai21|${B}j2-`), 'ai21'],
    [new RegExp(String.raw`grok|${B}x-?ai\/`), 'grok'],

    [new RegExp(String.raw`qwen|qwq|qvq|tongyi|z-image|${B}wan[-\d]`), 'qwen'],
    [/codegeex/, 'codegeex'],
    [/cogview/, 'cogview'],
    [/cogvideo/, 'cogvideo'],
    [/chatglm/, 'chatglm'],
    [/glm-[\d.]+v/, 'glmv'],
    [/glm|zhipu|z-ai\/|zai-org\/|thudm\//, 'zhipu'],
    // Bare `k3`, `k3.1-pro` on Kimi Coding; `k2-think` is MBZUAI's, so K2 is left out.
    [/kimi|moonshot|^k[3-9](?:\.\d+)?(?:-|$)/, 'kimi'],
    [/hailuo/, 'hailuo'],
    [/minimax|abab/, 'minimax'],
    [new RegExp(String.raw`doubao|seedream|seedance|seededit|${B}seed[-_.\d]|${B}ep-20\d`), 'doubao'],
    [/jimeng/, 'jimeng'],
    [/bytedance|ui-tars|skylark/, 'bytedance'],
    [new RegExp(String.raw`hunyuan|tencent|${B}hy-?\d`), 'hunyuan'],
    [/ernie|wenxin/, 'wenxin'],
    [/baidu|paddle/, 'baidu'],
    [new RegExp(String.raw`stepfun|${B}step-?\d`), 'stepfun'],
    [/baichuan/, 'baichuan'],
    [/internlm|internvl|intern-s\d/, 'internlm'],
    [new RegExp(String.raw`${B}yi-|01-ai`), 'yi'],
    [/mimo|xiaomi/, 'xiaomimimo'],
    [/longcat|meituan/, 'longcat'],
    [new RegExp(String.raw`inclusionai|${B}(?:ling|ring|ming)(?:[-_.\d]|$)|llada`), 'ling'],
    [/sensenova|sensetime/, 'sensenova'],
    [/megrez|infinigence/, 'infinigence'],
    [new RegExp(String.raw`${B}kat-`), 'kwaikat'],
    [/kwaipilot/, 'kwaipilot'],
    [new RegExp(String.raw`${B}kling`), 'kling'],
    [/kolors/, 'kolors'],

    [new RegExp(String.raw`${B}nova(?:[-_.]|$)`), 'nova'],
    [/amazon/, 'aws'],
    [/granite|ibm/, 'ibm'],
    [new RegExp(String.raw`upstage|${B}solar(?:[-_.]|$)`), 'upstage'],
    [/voyage/, 'voyage'],
    [/jina/, 'jina'],
    [/bge|baai/, 'baai'],
    [/mercury|inception/, 'inception'],
    [/relace/, 'relace'],
    [new RegExp(String.raw`liquid|${B}lfm[-\d]`), 'liquid'],
    [/dbrx|databricks/, 'dbrx'],
    [/inflection/, 'inflection'],
    [/cerebras/, 'cerebras'],
    [/huggingface|smollm/, 'huggingface'],
    [/eleven/, 'elevenlabs'],
    [new RegExp(String.raw`${B}aion`), 'aionlabs'],
    [new RegExp(String.raw`${B}flux|bfl\/|black-forest`), 'flux'],
    [/stability|stable-diffusion|sdxl|sd3/, 'stability'],
    [/ideogram/, 'ideogram'],
    [/recraft/, 'recraft'],
    [/runway/, 'runway'],
    [/suno/, 'suno'],
    [/happy-?horse/, 'happyhorse'],
    [/sakana/, 'sakana'],
    [new RegExp(String.raw`dots-?studio|${B}dots[\d.]`), 'dotsstudio'],
    [/pixverse/, 'pixverse'],
    [/agnes|sapiens-ai/, 'agnesai'],
    [/reka/, 'reka'],
    [/poolside/, 'poolside'],
    [/perceptron/, 'perceptron'],
    [/reflection/, 'reflection'],
    // Services' own models, after every family they also serve (`accounts/fireworks/models/glm-5p3`).
    [/fireworks/, 'fireworks'],
    [/openrouter/, 'openrouter'],
    [/opencode|big-pickle/, 'opencode'],
    // Cohere's own embedding and rerank models carry no family name.
    [/^(?:embed|rerank)-/, 'cohere'],
]

/** Brand of a connection type's own models, for ids that name no family. */
const CONNECTION_BRANDS: Partial<Record<AgentConnectionType, ModelBrandId>> = {
    chatgpt: 'openai',
    openai: 'openai',
    deepseek: 'deepseek',
    anthropic: 'claude',
    google: 'gemini',
    'opencode-go': 'opencode',
    'opencode-zen': 'opencode',
}

const BRANDS = new Map<ModelBrandId, ModelBrand>(
    (Object.keys(MODEL_BRANDS) as ModelBrandId[]).map((id) => {
        const { name, icon } = MODEL_BRANDS[id]
        return [id, Object.freeze({ id, name, icon, color: icon.endsWith('-color') })]
    })
)

export function listModelBrands(): ModelBrand[] {
    return [...BRANDS.values()]
}

/** The brand of a model by its id, else by its connection type; null when neither tells. */
export function getModelBrand(modelId: string, providerType?: AgentConnectionType): ModelBrand | null {
    const id = modelId.trim().toLowerCase()
    if (id) {
        for (const [pattern, brand] of MODEL_BRAND_RULES) {
            if (pattern.test(id)) return BRANDS.get(brand) ?? null
        }
    }
    const fallback = providerType ? CONNECTION_BRANDS[providerType] : undefined
    return fallback ? BRANDS.get(fallback) ?? null : null
}
