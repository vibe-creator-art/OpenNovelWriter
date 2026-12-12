import type { CSSProperties } from 'react'
import type { StaticImageData } from 'next/image'
import type { AgentConnectionType } from '@/lib/agent-models'
import { getModelBrand, type ModelBrandIcon } from '@/lib/model-brands'
import { cn } from '@/lib/utils'

// One static import per icon the brand table names, so the build emits these files and not all
// 1001 of the package. Each import is only a URL; the browser fetches an icon when one is shown.
import openai from '@lobehub/icons-static-svg/icons/openai.svg'
import dalleColor from '@lobehub/icons-static-svg/icons/dalle-color.svg'
import soraColor from '@lobehub/icons-static-svg/icons/sora-color.svg'
import claudeColor from '@lobehub/icons-static-svg/icons/claude-color.svg'
import geminiColor from '@lobehub/icons-static-svg/icons/gemini-color.svg'
import nanobananaColor from '@lobehub/icons-static-svg/icons/nanobanana-color.svg'
import gemma from '@lobehub/icons-static-svg/icons/gemma.svg'
import palmColor from '@lobehub/icons-static-svg/icons/palm-color.svg'
import googleColor from '@lobehub/icons-static-svg/icons/google-color.svg'
import deepseekColor from '@lobehub/icons-static-svg/icons/deepseek-color.svg'
import metaColor from '@lobehub/icons-static-svg/icons/meta-color.svg'
import museColor from '@lobehub/icons-static-svg/icons/muse-color.svg'
import mistralColor from '@lobehub/icons-static-svg/icons/mistral-color.svg'
import microsoftColor from '@lobehub/icons-static-svg/icons/microsoft-color.svg'
import nvidiaColor from '@lobehub/icons-static-svg/icons/nvidia-color.svg'
import nousresearch from '@lobehub/icons-static-svg/icons/nousresearch.svg'
import cohereColor from '@lobehub/icons-static-svg/icons/cohere-color.svg'
import ayaColor from '@lobehub/icons-static-svg/icons/aya-color.svg'
import ai21 from '@lobehub/icons-static-svg/icons/ai21.svg'
import perplexityColor from '@lobehub/icons-static-svg/icons/perplexity-color.svg'
import grok from '@lobehub/icons-static-svg/icons/grok.svg'
import qwenColor from '@lobehub/icons-static-svg/icons/qwen-color.svg'
import zhipuColor from '@lobehub/icons-static-svg/icons/zhipu-color.svg'
import glmvColor from '@lobehub/icons-static-svg/icons/glmv-color.svg'
import chatglmColor from '@lobehub/icons-static-svg/icons/chatglm-color.svg'
import codegeexColor from '@lobehub/icons-static-svg/icons/codegeex-color.svg'
import cogviewColor from '@lobehub/icons-static-svg/icons/cogview-color.svg'
import cogvideoColor from '@lobehub/icons-static-svg/icons/cogvideo-color.svg'
import kimi from '@lobehub/icons-static-svg/icons/kimi.svg'
import minimaxColor from '@lobehub/icons-static-svg/icons/minimax-color.svg'
import hailuoColor from '@lobehub/icons-static-svg/icons/hailuo-color.svg'
import doubaoColor from '@lobehub/icons-static-svg/icons/doubao-color.svg'
import jimengColor from '@lobehub/icons-static-svg/icons/jimeng-color.svg'
import bytedanceColor from '@lobehub/icons-static-svg/icons/bytedance-color.svg'
import hunyuanColor from '@lobehub/icons-static-svg/icons/hunyuan-color.svg'
import wenxinColor from '@lobehub/icons-static-svg/icons/wenxin-color.svg'
import baiduColor from '@lobehub/icons-static-svg/icons/baidu-color.svg'
import stepfunColor from '@lobehub/icons-static-svg/icons/stepfun-color.svg'
import baichuanColor from '@lobehub/icons-static-svg/icons/baichuan-color.svg'
import internlmColor from '@lobehub/icons-static-svg/icons/internlm-color.svg'
import yi from '@lobehub/icons-static-svg/icons/yi.svg'
import xiaomimimo from '@lobehub/icons-static-svg/icons/xiaomimimo.svg'
import longcat from '@lobehub/icons-static-svg/icons/longcat.svg'
import lingColor from '@lobehub/icons-static-svg/icons/ling-color.svg'
import sensenovaColor from '@lobehub/icons-static-svg/icons/sensenova-color.svg'
import infinigenceColor from '@lobehub/icons-static-svg/icons/infinigence-color.svg'
import kwaipilot from '@lobehub/icons-static-svg/icons/kwaipilot.svg'
import kwaikat from '@lobehub/icons-static-svg/icons/kwaikat.svg'
import klingColor from '@lobehub/icons-static-svg/icons/kling-color.svg'
import kolorsColor from '@lobehub/icons-static-svg/icons/kolors-color.svg'
import novaColor from '@lobehub/icons-static-svg/icons/nova-color.svg'
import aws from '@lobehub/icons-static-svg/icons/aws.svg'
import ibm from '@lobehub/icons-static-svg/icons/ibm.svg'
import arceeColor from '@lobehub/icons-static-svg/icons/arcee-color.svg'
import upstageColor from '@lobehub/icons-static-svg/icons/upstage-color.svg'
import voyage from '@lobehub/icons-static-svg/icons/voyage.svg'
import jina from '@lobehub/icons-static-svg/icons/jina.svg'
import baai from '@lobehub/icons-static-svg/icons/baai.svg'
import deepcogitoColor from '@lobehub/icons-static-svg/icons/deepcogito-color.svg'
import inception from '@lobehub/icons-static-svg/icons/inception.svg'
import relace from '@lobehub/icons-static-svg/icons/relace.svg'
import liquid from '@lobehub/icons-static-svg/icons/liquid.svg'
import ai2Color from '@lobehub/icons-static-svg/icons/ai2-color.svg'
import dbrxColor from '@lobehub/icons-static-svg/icons/dbrx-color.svg'
import inflection from '@lobehub/icons-static-svg/icons/inflection.svg'
import cerebras from '@lobehub/icons-static-svg/icons/cerebras.svg'
import huggingfaceColor from '@lobehub/icons-static-svg/icons/huggingface-color.svg'
import dolphin from '@lobehub/icons-static-svg/icons/dolphin.svg'
import elevenlabs from '@lobehub/icons-static-svg/icons/elevenlabs.svg'
import aionlabs from '@lobehub/icons-static-svg/icons/aionlabs.svg'
import flux from '@lobehub/icons-static-svg/icons/flux.svg'
import stabilityColor from '@lobehub/icons-static-svg/icons/stability-color.svg'
import ideogram from '@lobehub/icons-static-svg/icons/ideogram.svg'
import recraft from '@lobehub/icons-static-svg/icons/recraft.svg'
import runway from '@lobehub/icons-static-svg/icons/runway.svg'
import suno from '@lobehub/icons-static-svg/icons/suno.svg'
import happyhorse from '@lobehub/icons-static-svg/icons/happyhorse.svg'
import sakanaColor from '@lobehub/icons-static-svg/icons/sakana-color.svg'
import dotsstudio from '@lobehub/icons-static-svg/icons/dotsstudio.svg'
import pixverseColor from '@lobehub/icons-static-svg/icons/pixverse-color.svg'
import agnesai from '@lobehub/icons-static-svg/icons/agnesai.svg'
import reka from '@lobehub/icons-static-svg/icons/reka.svg'
import poolsideColor from '@lobehub/icons-static-svg/icons/poolside-color.svg'
import perceptron from '@lobehub/icons-static-svg/icons/perceptron.svg'
import reflection from '@lobehub/icons-static-svg/icons/reflection.svg'
import fireworksColor from '@lobehub/icons-static-svg/icons/fireworks-color.svg'
import openrouter from '@lobehub/icons-static-svg/icons/openrouter.svg'
import opencode from '@lobehub/icons-static-svg/icons/opencode.svg'

/** Turbopack hands an SVG from node_modules over as its URL; webpack hands over `{ src, width, height }`. */
type IconAsset = string | StaticImageData

const ICONS: Record<ModelBrandIcon, IconAsset> = {
    openai,
    'dalle-color': dalleColor,
    'sora-color': soraColor,
    'claude-color': claudeColor,
    'gemini-color': geminiColor,
    'nanobanana-color': nanobananaColor,
    gemma,
    'palm-color': palmColor,
    'google-color': googleColor,
    'deepseek-color': deepseekColor,
    'meta-color': metaColor,
    'muse-color': museColor,
    'mistral-color': mistralColor,
    'microsoft-color': microsoftColor,
    'nvidia-color': nvidiaColor,
    nousresearch,
    'cohere-color': cohereColor,
    'aya-color': ayaColor,
    ai21,
    'perplexity-color': perplexityColor,
    grok,
    'qwen-color': qwenColor,
    'zhipu-color': zhipuColor,
    'glmv-color': glmvColor,
    'chatglm-color': chatglmColor,
    'codegeex-color': codegeexColor,
    'cogview-color': cogviewColor,
    'cogvideo-color': cogvideoColor,
    kimi,
    'minimax-color': minimaxColor,
    'hailuo-color': hailuoColor,
    'doubao-color': doubaoColor,
    'jimeng-color': jimengColor,
    'bytedance-color': bytedanceColor,
    'hunyuan-color': hunyuanColor,
    'wenxin-color': wenxinColor,
    'baidu-color': baiduColor,
    'stepfun-color': stepfunColor,
    'baichuan-color': baichuanColor,
    'internlm-color': internlmColor,
    yi,
    xiaomimimo,
    longcat,
    'ling-color': lingColor,
    'sensenova-color': sensenovaColor,
    'infinigence-color': infinigenceColor,
    kwaipilot,
    kwaikat,
    'kling-color': klingColor,
    'kolors-color': kolorsColor,
    'nova-color': novaColor,
    aws,
    ibm,
    'arcee-color': arceeColor,
    'upstage-color': upstageColor,
    voyage,
    jina,
    baai,
    'deepcogito-color': deepcogitoColor,
    inception,
    relace,
    liquid,
    'ai2-color': ai2Color,
    'dbrx-color': dbrxColor,
    inflection,
    cerebras,
    'huggingface-color': huggingfaceColor,
    dolphin,
    elevenlabs,
    aionlabs,
    flux,
    'stability-color': stabilityColor,
    ideogram,
    recraft,
    runway,
    suno,
    happyhorse,
    'sakana-color': sakanaColor,
    dotsstudio,
    'pixverse-color': pixverseColor,
    agnesai,
    reka,
    'poolside-color': poolsideColor,
    perceptron,
    reflection,
    'fireworks-color': fireworksColor,
    openrouter,
    opencode,
}

function iconStyle(asset: IconAsset, color: boolean): CSSProperties {
    const url = `url("${typeof asset === 'string' ? asset : asset.src}")`
    if (color) return { backgroundImage: url, backgroundSize: 'contain', backgroundPosition: 'center', backgroundRepeat: 'no-repeat' }
    // A mono icon is a mask over the text colour, so it follows the theme and muted or disabled
    // text like a lucide icon does. Inline, with the -webkit- copy for older Chromium.
    const mask = `${url} center / contain no-repeat`
    return { backgroundColor: 'currentColor', WebkitMask: mask, mask }
}

export type ModelIconProps = {
    modelId: string
    /** Brand for ids that name no model family, e.g. a ChatGPT connection's models are OpenAI's. */
    providerType?: AgentConnectionType
    /** Shown by its first letter when no brand is known; the model id by default. */
    label?: string
    className?: string
}

/** The brand icon of a model, 16 px unless `className` sizes it. Decorative: the name sits next to it. */
export function ModelIcon({ modelId, providerType, label, className }: ModelIconProps) {
    const brand = getModelBrand(modelId, providerType)
    if (!brand) {
        const text = label?.trim() || modelId.trim().split('/').pop() || '?'
        return (
            <span
                aria-hidden="true"
                className={cn(
                    'flex h-4 w-4 shrink-0 items-center justify-center rounded-sm border border-muted bg-muted/40 text-[9px] font-semibold uppercase leading-none text-muted-foreground',
                    className
                )}
            >
                {text.charAt(0)}
            </span>
        )
    }
    return (
        <span
            aria-hidden="true"
            data-model-brand={brand.id}
            className={cn('inline-block h-4 w-4 shrink-0', className)}
            style={iconStyle(ICONS[brand.icon], brand.color)}
        />
    )
}
