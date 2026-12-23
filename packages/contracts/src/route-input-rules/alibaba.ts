import type { RouteInputRule } from '../route-input-rules';

const checkedAt = '2026-12-23';
const docs = 'https://www.alibabacloud.com/help/en/model-studio';

const cosyVoiceSource = {
  url: `${docs}/cosyvoice-voice-list`,
  checkedAt,
  note: 'The list gives the regions of each voice. A cloned voice is named {target_model}-{prefix}-{id}.',
};
const flashVoices =
  'longanyang longanhuan longhuhu_v3 longjielidou_v3 longshanshan_v3 longniuniu_v3 longanyue_v3 longshange_v3 longanmin_v3 longyingxiao_v3 longyingxun_v3 longyingtao_v3 longanyun_v3 longanwen_v3 longanli_v3 longanlang_v3 longyingmu_v3 longhua_v3 longwan_v3 longanzhi_v3 longanya_v3 longanqin_v3 longwanjun_v3 longyichen_v3 longlaobo_v3 longlaoyi_v3 longjiqi_v3 longhouge_v3 longdaiyu_v3 longanxuan_v3'.split(
    ' ',
  );
const flashVoicesInBeijingOnly =
  'longanhuan_v3 longpaopao_v3 longxian_v3 longling_v3 longjiaxin_v3 longjiayi_v3 longlaotie_v3 longfei_v3 longyingjing_v3 longyingling_v3 longxiaochun_v3 longxiaoxia_v3 longyumi_v3 longantai_v3 longcheng_v3 longze_v3 longzhe_v3 longyan_v3 longxing_v3 longtian_v3 longqiang_v3 longfeifei_v3 longhao_v3 longanrou_v3 longhan_v3 longanling_v3 longmiao_v3 longsanshu_v3 longyuan_v3 longyue_v3 longxiu_v3 longnan_v3 longanran_v3 longshuo_v3 longshu_v3 loongbella_v3'.split(
    ' ',
  );
const clonedFlashVoice = /^cosyvoice-v3-flash-/;

const qwenVoices =
  'Cherry,Serena,Ethan,Chelsie,Momo,Vivian,Moon,Maia,Kai,Nofish,Bella,Jennifer,Ryan,Katerina,Aiden,Eldric Sage,Mia,Mochi,Bellona,Vincent,Bunny,Neil,Elias,Arthur,Nini,Seren,Pip,Stella,Bodega,Sonrisa,Alek,Dolce,Sohee,Ono Anna,Lenn,Emilien,Andre,Radio Gol,Jada,Dylan,Li,Marcus,Roy,Peter,Sunny,Eric,Rocky,Kiki'.split(
    ',',
  );

const qwenImageSource = {
  url: `${docs}/qwen-image-generation-and-editing-api-reference`,
  checkedAt,
};

export const alibabaInputRules: readonly RouteInputRule[] = [
  {
    modelIds: ['alibaba/cosyvoice-v3-plus'],
    source: cosyVoiceSource,
    voices: { names: ['longanyang', 'longanhuan'], pattern: /^cosyvoice-v3-plus-/ },
  },
  {
    modelIds: ['alibaba/cosyvoice-v3-flash'],
    deploymentIds: ['alibaba-model-studio-ap-southeast-1'],
    source: cosyVoiceSource,
    voices: {
      names: flashVoices,
      pattern: clonedFlashVoice,
      hint: 'Others, such as longxiaochun_v3, are only on the Beijing route.',
    },
  },
  {
    modelIds: ['alibaba/cosyvoice-v3-flash'],
    deploymentIds: ['alibaba-model-studio-cn-beijing'],
    source: cosyVoiceSource,
    voices: {
      names: [...flashVoices, ...flashVoicesInBeijingOnly],
      pattern: clonedFlashVoice,
    },
  },
  {
    modelIds: ['qwen/qwen3-tts-flash'],
    source: { url: `${docs}/qwen-tts-voice-list`, checkedAt },
    voices: {
      names: qwenVoices,
      // The adapter corrects the case and the underscores, such as Ono_anna for Ono Anna.
      pattern: new RegExp(`^(?:${qwenVoices.join('|').replaceAll(' ', '[ _]')})$`, 'i'),
    },
  },
  {
    modelIds: ['alibaba/happy-wan', 'alibaba/happy-wan-prime'],
    operations: ['video-extend'],
    source: {
      url: `${docs}/happywan-video-generation-api-reference`,
      checkedAt,
      note: 'Video extension only accepts reference_video.',
    },
    references: { image: 0, audio: 0 },
  },
  {
    modelIds: ['alibaba/wan-3.0', 'alibaba/wan-3.0-prime'],
    operations: ['reference-to-video'],
    source: {
      url: `${docs}/wan3-video-generation-api-reference`,
      checkedAt,
      note: 'Input and output video together are at most 30 seconds, and each input clip is at least 1 second.',
    },
    check: ({ duration, references }) =>
      typeof duration === 'number' &&
      duration > 29 &&
      references?.some(({ type }) => type === 'video')
        ? {
            code: 'incompatible_combination',
            field: 'input.duration',
            message:
              'Alibaba Cloud takes at most 30 seconds of input and output video together. Shorten duration by the length of the reference videos.',
            limit: 29,
            received: duration,
          }
        : undefined,
  },
  {
    modelIds: ['qwen/image-2.1-turbo', 'alibaba/qwen-image-2.1-pro'],
    source: {
      ...qwenImageSource,
      note: 'Only the qwen-image-3.0 series supports negative_prompt.',
    },
    check: ({ negativePrompt }) =>
      negativePrompt?.trim()
        ? {
            code: 'unsupported_argument',
            field: 'input.negativePrompt',
            message:
              'Alibaba Cloud does not use a negative prompt with Qwen Image 2.1. Say what to avoid in the prompt, or use alibaba/qwen-image-3.0-pro.',
          }
        : undefined,
  },
  {
    modelIds: ['qwen/image-2.1-turbo', 'alibaba/qwen-image-2.1-pro', 'alibaba/qwen-image-3.0-pro'],
    source: qwenImageSource,
    // The adapter leaves out -1, our value for a random seed.
    seed: { min: -1, max: 2_147_483_647 },
  },
];
