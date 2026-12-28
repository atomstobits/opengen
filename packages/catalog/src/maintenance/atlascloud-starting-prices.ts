/**
 * What Atlas Cloud's price page shows for each endpoint that OpenGen uses, and the last day on
 * which our full prices for it were confirmed.
 *
 * Since about 25 December 2026 the page gives one rounded starting price per model, and no price
 * per resolution, option or token. The daily price check therefore watches the starting price, the
 * list price and the discount. In 17 archived copies of the full page from 1 to 24 December, all 58
 * price changes in the tiers that OpenGen offers also changed the discount, or the lowest price or
 * list price of the model.
 *
 * When the check reports a change, or you add an endpoint:
 * 1. Get the full prices, and correct ours if they differ. Atlas Cloud's price calculator
 *    (`POST /api/v1/model/calculate`) gives the exact price of a request. It makes no job and
 *    charges nothing, but it needs an account key. Without one, read the model's own page.
 * 2. Put the text from the report and that day's date here.
 *
 * Prices of 24 December 2026 were confirmed with the last full page:
 * https://web.archive.org/web/20261224115619/https://www.atlascloud.ai/pricing/models
 * The texts are from the page of 27 December 2026. No discount had changed in between. Many
 * starting prices belong to an option that the full page did not list, or are rough estimates.
 *
 * Prices of 28 December 2026 were confirmed with the calculator, for every resolution and for the
 * options that change the price. The page starts lower than what a request costs: it leaves out
 * the 10% that Atlas Cloud adds to FLUX 3, and the cost of thinking on Nano Banana 3.
 */
export const atlasCloudStartingPrices: Readonly<
  Record<string, readonly [shown: string, pricesConfirmedOn: string]>
> = {
  'alibaba/happyhorse-1.1/image-to-video': ['$0.07/s, list $0.07, no discount', '2026-12-24'],
  'alibaba/happyhorse-1.1/reference-to-video': ['$0.07/s, list $0.07, no discount', '2026-12-24'],
  'alibaba/happyhorse-1.1/text-to-video': ['$0.07/s, list $0.07, no discount', '2026-12-24'],
  'alibaba/happywan-prime/image-to-video': ['$0.065/s, list $0.068, 5% off', '2026-12-24'],
  'alibaba/happywan-prime/reference-to-video': ['$0.065/s, list $0.068, 5% off', '2026-12-24'],
  'alibaba/happywan-prime/text-to-video': ['$0.065/s, list $0.068, 5% off', '2026-12-24'],
  'alibaba/happywan-prime/video-edit': ['$0.065/s, list $0.068, 5% off', '2026-12-24'],
  'alibaba/happywan-prime/video-extend': ['$0.065/s, list $0.068, 5% off', '2026-12-24'],
  'alibaba/happywan/image-to-video': ['$0.045/s, list $0.05, 10% off', '2026-12-24'],
  'alibaba/happywan/reference-to-video': ['$0.045/s, list $0.05, 10% off', '2026-12-24'],
  'alibaba/happywan/text-to-video': ['$0.045/s, list $0.05, 10% off', '2026-12-24'],
  'alibaba/happywan/video-edit': ['$0.045/s, list $0.05, 10% off', '2026-12-24'],
  'alibaba/happywan/video-extend': ['$0.045/s, list $0.05, 10% off', '2026-12-24'],
  'alibaba/wan-3.0-prime/image-to-video': ['$0.061/s, list $0.068, 10% off', '2026-12-24'],
  'alibaba/wan-3.0-prime/reference-to-video': ['$0.061/s, list $0.068, 10% off', '2026-12-24'],
  'alibaba/wan-3.0-prime/text-to-video': ['$0.061/s, list $0.068, 10% off', '2026-12-24'],
  'alibaba/wan-3.0/image-to-video': ['$0.04/s, list $0.05, 20% off', '2026-12-24'],
  'alibaba/wan-3.0/reference-to-video': ['$0.04/s, list $0.05, 20% off', '2026-12-24'],
  'alibaba/wan-3.0/text-to-video': ['$0.04/s, list $0.05, 20% off', '2026-12-24'],
  'black-forest-labs/flux-3/edit': ['$0.02/pic, list $0.02, no discount', '2026-12-28'],
  'black-forest-labs/flux-3/edit-video': ['$0.03/s, list $0.03, no discount', '2026-12-28'],
  'black-forest-labs/flux-3/extend-video': ['$0.41/s, list $0.41, no discount', '2026-12-28'],
  'black-forest-labs/flux-3/image-to-video': ['$0.17/s, list $0.17, no discount', '2026-12-28'],
  'black-forest-labs/flux-3/text-to-image': ['$0.02/pic, list $0.02, no discount', '2026-12-28'],
  'black-forest-labs/flux-3/text-to-video': ['$0.17/s, list $0.17, no discount', '2026-12-28'],
  'bria/rmbg-2.0/remove-background': ['$0.02/pic, list $0.02, no discount', '2026-12-24'],
  'bytedance/seed-audio-1.5/text-to-audio': ['$0.192/minute, list $0.24, 20% off', '2026-12-24'],
  'bytedance/seedance-2.0-fast/image-to-video': ['$0.072/s, list $0.09, 20% off', '2026-12-24'],
  'bytedance/seedance-2.0-fast/reference-to-video': ['$0.072/s, list $0.09, 20% off', '2026-12-24'],
  'bytedance/seedance-2.0-fast/text-to-video': ['$0.072/s, list $0.09, 20% off', '2026-12-24'],
  'bytedance/seedance-2.0-mini/image-to-video': ['$0.045/s, list $0.056, 20% off', '2026-12-24'],
  'bytedance/seedance-2.0-mini/reference-to-video': [
    '$0.045/s, list $0.056, 20% off',
    '2026-12-24',
  ],
  'bytedance/seedance-2.0-mini/text-to-video': ['$0.045/s, list $0.056, 20% off', '2026-12-24'],
  'bytedance/seedance-2.0-us/image-to-video': ['$0.135/s, list $0.135, no discount', '2026-12-24'],
  'bytedance/seedance-2.0-us/reference-to-video': [
    '$0.135/s, list $0.135, no discount',
    '2026-12-24',
  ],
  'bytedance/seedance-2.0-us/text-to-video': ['$0.135/s, list $0.135, no discount', '2026-12-24'],
  'bytedance/seedance-2.0/image-to-video': ['$0.084/s, list $0.112, 25% off', '2026-12-24'],
  'bytedance/seedance-2.0/reference-to-video': ['$0.084/s, list $0.112, 25% off', '2026-12-24'],
  'bytedance/seedance-2.0/text-to-video': ['$0.084/s, list $0.112, 25% off', '2026-12-24'],
  'bytedance/seedance-2.5-flash/image-to-video': ['$0.117/s, list $0.167, 30% off', '2026-12-24'],
  'bytedance/seedance-2.5-flash/reference-to-video': [
    '$0.117/s, list $0.167, 30% off',
    '2026-12-24',
  ],
  'bytedance/seedance-2.5-flash/text-to-video': ['$0.117/s, list $0.167, 30% off', '2026-12-24'],
  'bytedance/seedance-2.5-us/image-to-video': ['$0.2/s, list $0.2, no discount', '2026-12-24'],
  'bytedance/seedance-2.5-us/reference-to-video': ['$0.2/s, list $0.2, no discount', '2026-12-24'],
  'bytedance/seedance-2.5-us/text-to-video': ['$0.2/s, list $0.2, no discount', '2026-12-24'],
  'bytedance/seedance-2.5/image-to-video': ['$0.125/s, list $0.167, 25% off', '2026-12-24'],
  'bytedance/seedance-2.5/reference-to-video': ['$0.125/s, list $0.167, 25% off', '2026-12-24'],
  'bytedance/seedance-2.5/text-to-video': ['$0.125/s, list $0.167, 25% off', '2026-12-24'],
  'bytedance/seedance-v1-pro-fast/image-to-video': ['$0.009/s, list $0.01, 10% off', '2026-12-24'],
  'bytedance/seedance-v1-pro-fast/text-to-video': ['$0.009/s, list $0.01, 10% off', '2026-12-24'],
  'bytedance/seedance-v1-pro-i2v-1080p': ['$0.11/s, list $0.122, 10% off', '2026-12-24'],
  'bytedance/seedance-v1-pro-t2v-1080p': ['$0.11/s, list $0.122, 10% off', '2026-12-24'],
  'bytedance/seedream-v4': ['$0.027/pic, list $0.03, 10% off', '2026-12-24'],
  'bytedance/seedream-v4.5': ['$0.036/pic, list $0.04, 10% off', '2026-12-24'],
  'bytedance/seedream-v4.5/edit': ['$0.036/pic, list $0.04, 10% off', '2026-12-24'],
  'bytedance/seedream-v4/edit': ['$0.027/pic, list $0.03, 10% off', '2026-12-24'],
  'bytedance/seedream-v5.0-flash/edit': ['$0.02/pic, list $0.02, no discount', '2026-12-24'],
  'bytedance/seedream-v5.0-flash/text-to-image': [
    '$0.02/pic, list $0.02, no discount',
    '2026-12-24',
  ],
  'bytedance/seedream-v5.0-lite': ['$0.032/pic, list $0.035, 10% off', '2026-12-24'],
  'bytedance/seedream-v5.0-lite/edit': ['$0.032/pic, list $0.035, 10% off', '2026-12-24'],
  'bytedance/seedream-v5.0-pro/edit': ['$0.036/pic, list $0.045, 20% off', '2026-12-24'],
  'bytedance/seedream-v5.0-pro/text-to-image': ['$0.036/pic, list $0.045, 20% off', '2026-12-24'],
  'bytedance/seedream-v5.5/edit': ['$0.014/pic, list $0.02, 30% off', '2026-12-28'],
  'bytedance/seedream-v5.5/text-to-image': ['$0.014/pic, list $0.02, 30% off', '2026-12-28'],
  'elevenlabs/v3/text-to-speech': ['$0.1/1K chars, list $0.1, no discount', '2026-12-24'],
  'elevenlabs/v4-turbo/text-to-speech': ['$0.04/1K chars, list $0.05, 20% off', '2026-12-24'],
  'elevenlabs/v4/text-to-speech': ['$0.08/1K chars, list $0.1, 20% off', '2026-12-24'],
  'google/gemini-omni-1.1-flash/image-to-video': ['$0.039/s, list $0.043, 10% off', '2026-12-24'],
  'google/gemini-omni-1.1-flash/reference-to-video': [
    '$0.037/s, list $0.041, 10% off',
    '2026-12-24',
  ],
  'google/gemini-omni-1.1-flash/text-to-video': ['$0.037/s, list $0.041, 10% off', '2026-12-24'],
  'google/gemini-omni-1.1-flash/video-edit': ['$0.037/s, list $0.041, 10% off', '2026-12-24'],
  'google/gemini-omni-1.1-flash/video-extend': ['$0.037/s, list $0.041, 10% off', '2026-12-24'],
  'google/gemini-omni-1.2-flash/image-to-video': ['$0.023/s, list $0.028, 20% off', '2026-12-24'],
  'google/gemini-omni-1.2-flash/reference-to-video': [
    '$0.023/s, list $0.028, 20% off',
    '2026-12-24',
  ],
  'google/gemini-omni-1.2-flash/text-to-video': ['$0.023/s, list $0.028, 20% off', '2026-12-24'],
  'google/gemini-omni-1.2-flash/video-edit': ['$0.023/s, list $0.028, 20% off', '2026-12-24'],
  'google/gemini-omni-1.2-flash/video-extend': ['$0.023/s, list $0.028, 20% off', '2026-12-24'],
  'google/nano-banana-2-lite/edit': ['$0.04/pic, list $0.04, no discount', '2026-12-24'],
  'google/nano-banana-2-lite/edit-developer': ['$0.014/pic, list $0.04, 65% off', '2026-12-24'],
  'google/nano-banana-2-lite/text-to-image': ['$0.04/pic, list $0.04, no discount', '2026-12-24'],
  'google/nano-banana-2-lite/text-to-image-developer': [
    '$0.014/pic, list $0.04, 65% off',
    '2026-12-24',
  ],
  'google/nano-banana-2.1-developer/edit': ['$0.018/pic, list $0.05, 65% off', '2026-12-24'],
  'google/nano-banana-2.1-developer/text-to-image': [
    '$0.018/pic, list $0.05, 65% off',
    '2026-12-24',
  ],
  'google/nano-banana-2.1/edit': ['$0.04/pic, list $0.05, 20% off', '2026-12-24'],
  'google/nano-banana-2.1/text-to-image': ['$0.04/pic, list $0.05, 20% off', '2026-12-24'],
  'google/nano-banana-2/edit': ['$0.08/pic, list $0.08, no discount', '2026-12-24'],
  'google/nano-banana-2/edit-developer': ['$0.028/pic, list $0.08, 65% off', '2026-12-24'],
  'google/nano-banana-2/text-to-image': ['$0.08/pic, list $0.08, no discount', '2026-12-24'],
  'google/nano-banana-2/text-to-image-developer': ['$0.028/pic, list $0.08, 65% off', '2026-12-24'],
  'google/nano-banana-3/edit': ['$0.026/pic, list $0.034, 25% off', '2026-12-28'],
  'google/nano-banana-3/text-to-image': ['$0.026/pic, list $0.034, 25% off', '2026-12-28'],
  'google/nano-banana-3/upscale': ['$0.038/pic, list $0.05, 25% off', '2026-12-28'],
  'google/nano-banana-pro/edit': ['$0.14/pic, list $0.14, no discount', '2026-12-24'],
  'google/nano-banana-pro/edit-developer': ['$0.049/pic, list $0.14, 65% off', '2026-12-24'],
  'google/nano-banana-pro/edit-ultra': ['$0.15/pic, list $0.15, no discount', '2026-12-24'],
  'google/nano-banana-pro/text-to-image': ['$0.14/pic, list $0.14, no discount', '2026-12-24'],
  'google/nano-banana-pro/text-to-image-developer': [
    '$0.049/pic, list $0.14, 65% off',
    '2026-12-24',
  ],
  'google/nano-banana-pro/text-to-image-ultra': [
    '$0.15/pic, list $0.15, no discount',
    '2026-12-24',
  ],
  'kwaivgi/kling-image-v4.0/text-to-image': ['$0.057/pic, list $0.063, 10% off', '2026-12-24'],
  'kwaivgi/kling-v4.0-flash/image-to-video': ['$0.066/s, list $0.094, 30% off', '2026-12-24'],
  'kwaivgi/kling-v4.0-flash/reference-to-video': ['$0.066/s, list $0.094, 30% off', '2026-12-24'],
  'kwaivgi/kling-v4.0-flash/text-to-video': ['$0.066/s, list $0.094, 30% off', '2026-12-24'],
  'kwaivgi/kling-v4.0-flash/video-edit': ['$0.066/s, list $0.094, 30% off', '2026-12-24'],
  'kwaivgi/kling-v4.0/image-to-video': ['$0.091/s, list $0.157, 42% off', '2026-12-24'],
  'kwaivgi/kling-v4.0/reference-to-video': ['$0.091/s, list $0.157, 42% off', '2026-12-24'],
  'kwaivgi/kling-v4.0/text-to-video': ['$0.091/s, list $0.157, 42% off', '2026-12-24'],
  'kwaivgi/kling-v4.0/video-edit': ['$0.091/s, list $0.157, 42% off', '2026-12-24'],
  'minimax/h3-developer/image-to-video': ['$0.015/s, list $0.05, 70% off', '2026-12-24'],
  'minimax/h3-developer/reference-to-video': ['$0.015/s, list $0.05, 70% off', '2026-12-24'],
  'minimax/h3-developer/text-to-video': ['$0.015/s, list $0.05, 70% off', '2026-12-24'],
  'minimax/h3-image-developer/edit': ['$0.023/pic, list $0.046, 50% off', '2026-12-24'],
  'minimax/h3-image-developer/text-to-image': ['$0.02/pic, list $0.04, 50% off', '2026-12-24'],
  'minimax/h3-image-highspeed/edit': ['$0.041/pic, list $0.046, 10% off', '2026-12-24'],
  'minimax/h3-image-highspeed/text-to-image': ['$0.033/pic, list $0.036, 10% off', '2026-12-24'],
  'minimax/h3-image/edit': ['$0.024/pic, list $0.027, 10% off', '2026-12-24'],
  'minimax/h3-image/text-to-image': ['$0.021/pic, list $0.023, 10% off', '2026-12-24'],
  'minimax/h3-max/image-to-video': ['$0.048/s, list $0.05, 5% off', '2026-12-24'],
  'minimax/h3-max/reference-to-video': ['$0.048/s, list $0.05, 5% off', '2026-12-24'],
  'minimax/h3-max/text-to-video': ['$0.048/s, list $0.05, 5% off', '2026-12-24'],
  'minimax/h3/image-to-video': ['$0.038/s, list $0.038, no discount', '2026-12-24'],
  'minimax/h3/reference-to-video': ['$0.038/s, list $0.038, no discount', '2026-12-24'],
  'minimax/h3/text-to-video': ['$0.038/s, list $0.038, no discount', '2026-12-24'],
  'minimax/speech-2.8-hd': ['$0.07/1K chars, list $0.1, 30% off', '2026-12-24'],
  'minimax/speech-2.8-turbo': ['$0.042/1K chars, list $0.06, 30% off', '2026-12-24'],
  'openai/gpt-image-2-developer/edit': ['$0.005/pic, list $0.01, 50% off', '2026-12-24'],
  'openai/gpt-image-2-developer/text-to-image': ['$0.004/pic, list $0.009, 50% off', '2026-12-24'],
  'openai/gpt-image-2.5-flare-developer/edit': ['$0.03/pic, list $0.03, no discount', '2026-12-24'],
  'openai/gpt-image-2.5-flare-developer/text-to-image': [
    '$0.03/pic, list $0.03, no discount',
    '2026-12-24',
  ],
  'openai/gpt-image-2.5-flare/edit': ['$0.004/pic, list $0.006, 35% off', '2026-12-24'],
  'openai/gpt-image-2.5-flare/text-to-image': ['$0.003/pic, list $0.004, 35% off', '2026-12-24'],
  'openai/gpt-image-2.5-sunburst-developer/edit': [
    '$0.03/pic, list $0.03, no discount',
    '2026-12-24',
  ],
  'openai/gpt-image-2.5-sunburst-developer/text-to-image': [
    '$0.03/pic, list $0.03, no discount',
    '2026-12-24',
  ],
  'openai/gpt-image-2.5-sunburst/edit': ['$0.004/pic, list $0.006, 35% off', '2026-12-24'],
  'openai/gpt-image-2.5-sunburst/text-to-image': ['$0.003/pic, list $0.004, 35% off', '2026-12-24'],
  'openai/gpt-image-2.6-flare/edit': ['$0.006/pic, list $0.01, 35% off', '2026-12-24'],
  'openai/gpt-image-2.6-flare/text-to-image': ['$0.006/pic, list $0.009, 35% off', '2026-12-24'],
  'openai/gpt-image-2.6-sunburst/edit': ['$0.006/pic, list $0.01, 35% off', '2026-12-24'],
  'openai/gpt-image-2.6-sunburst/text-to-image': ['$0.006/pic, list $0.009, 35% off', '2026-12-24'],
  'openai/gpt-image-2/edit': ['$0.006/pic, list $0.006, no discount', '2026-12-24'],
  'openai/gpt-image-2/text-to-image': ['$0.004/pic, list $0.004, no discount', '2026-12-24'],
  'qwen-image-3.0-pro/edit': ['$0.04/pic, list $0.04, no discount', '2026-12-24'],
  'qwen-image-3.0-pro/text-to-image': ['$0.04/pic, list $0.04, no discount', '2026-12-24'],
  'xai/grok-imagine-image-2.0-developer/edit': ['$0.014/pic, list $0.04, 65% off', '2026-12-24'],
  'xai/grok-imagine-image-2.0-developer/text-to-image': [
    '$0.014/pic, list $0.04, 65% off',
    '2026-12-24',
  ],
  'xai/grok-imagine-image-2.0/edit': ['$0.044/pic, list $0.044, no discount', '2026-12-24'],
  'xai/grok-imagine-image-2.0/text-to-image': [
    '$0.044/pic, list $0.044, no discount',
    '2026-12-24',
  ],
  'xai/grok-imagine-video-v1.5-developer/image-to-video': [
    '$0.028/s, list $0.08, 65% off',
    '2026-12-24',
  ],
  'xai/grok-imagine-video-v1.5-developer/reference-to-video': [
    '$0.028/s, list $0.08, 65% off',
    '2026-12-24',
  ],
  'xai/grok-imagine-video-v1.5-developer/text-to-video': [
    '$0.028/s, list $0.08, 65% off',
    '2026-12-24',
  ],
  'xai/grok-imagine-video-v1.5-lite-developer/image-to-video': [
    '$0.007/s, list $0.02, 65% off',
    '2026-12-24',
  ],
  'xai/grok-imagine-video-v1.5-lite-developer/text-to-video': [
    '$0.007/s, list $0.02, 65% off',
    '2026-12-24',
  ],
  'xai/grok-imagine-video-v1.5-lite/image-to-video': [
    '$0.022/s, list $0.022, no discount',
    '2026-12-24',
  ],
  'xai/grok-imagine-video-v1.5-lite/text-to-video': [
    '$0.022/s, list $0.022, no discount',
    '2026-12-24',
  ],
  'xai/grok-imagine-video-v1.5/image-to-video': [
    '$0.088/s, list $0.088, no discount',
    '2026-12-24',
  ],
  'xai/grok-imagine-video-v1.5/reference-to-video': [
    '$0.088/s, list $0.088, no discount',
    '2026-12-24',
  ],
  'xai/grok-imagine-video-v1.5/text-to-video': ['$0.088/s, list $0.088, no discount', '2026-12-24'],
  'xai/grok-imagine-video/edit-video': ['$0.077/s, list $0.077, no discount', '2026-12-24'],
  'xai/grok-imagine-video/extend-video': ['$0.077/s, list $0.077, no discount', '2026-12-24'],
  'xai/tts-v1': ['$0.016/1K chars, list $0.016, no discount', '2026-12-24'],
};
