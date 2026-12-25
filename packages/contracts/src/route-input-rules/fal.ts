import type { RouteInputRule } from '../route-input-rules';

const schema = (endpoint: string, note: string) => ({
  url: `https://fal.ai/api/openapi/queue/openapi.json?endpoint_id=${endpoint}`,
  checkedAt: '2026-12-23',
  note,
});

const words = (list: string) => list.trim().split(/\s+/);
/** Also takes the names in another case or with spaces around them, which the adapter tidies up. */
const loosely = (names: readonly string[], ...others: string[]) =>
  new RegExp(`^\\s*(?:${[...names, ...others].join('|')})\\s*$`, 'i');

const grokVoices = words(`
  carina zagan helix orion luna iris altair zenith perseus helios lux kepler rigel cosmo celeste
  ursa sirius lumen castor naksh atlas aurora liora ara eve leo rex sal
`);
/** Without Callum, which ElevenLabs retires on 2026-12-31 with no replacement that it serves. */
const elevenLabsVoices = words(`
  Aria Roger Sarah Laura Charlie George River Liam Charlotte Alice Matilda Will Jessica Eric
  Bella Harry Chris Brian Daniel Lily Rachel Bill Adam
`);
const seedVoices = words(`
  owen_en mason_en zendaya_en dylan_en kayla_en megan_en valentino_en skye_en simba_en
  sharron_en ryan_en blair_en sunny_en myra_en rory_en marcus_en elliot_en stokie_en nora_en
  clark_en tom_en tim_en scarlet_en sarah_en russell_en ronald_en rachel_en elaine_en gavin_en
  colin_en natasha_en michael_kevin_en chip_en hank_en mel_en ivy_en lynn_en knightley_en
  kevin_en kate_en josiah_en josh_en joker_en joanne_en jimmy_en blaze_en jenny_en jane_en
  jamie_en jama_en wesley_en hayley_en beau_en gollum_en godfather_en theo_en levi_en desmond_en
  felix_en holly_en alfred_en jasper_en harrison_en lisa_en grace_en roman_en simon_en dean_en
  peter_en grant_en spencer_en doris_en julian_en orion_en david_en dacey_en alfie_en callum_en
  john_en bob_en leo_en adrian_en zoe_en brittney_en brad_pitt_en bill_en jones_en margaret_en
  charlotte_en reagan_en mpho_en naomi_en allison_en alex_en alberto_en rowan_en alice_en
  shannon_en daphne_en imogen_en rupert_en nigel_en wayne_en selina_en barnaby_en tobias_en
  harriet_en elspeth_en alistair_en declan_en pigsy_zh zhuang_zhou_zh lin_zhiya_zh tina_zh
  xiao_xue_zh he_xiaoyu_zh wu_zetian_zh xiao_ya_zh chen_wen_zh su_wan_zh chen_rou_zh ah_hu_zh
  maomao_zh vivi_xi_zh chan_ka_zh tuanzi_zh lin_zhixin_zh yueyue_zh xiao_yuan_zh taozi_zh
  gu_tian_zh xiao_tian_zh tang_sanzang_zh sun_wukong_zh sophie_zh shi_lang_zh sisi_zh ye_an_zh
  zi_xin_zh lin_tong_zh lin_jiaojiao_zh yi_chen_zh wen_yu_zh su_rou_zh chen_qing_zh
  lin_qingxin_zh nan_da_zh zizi_zh qing_cang_zh qiao_ling_zh granny_chen_zh peppa_pig_zh
  jane_foster_zh meng_bao_zh mizai_zh meng_ya_zh mei_lin_zh yun_zhou_zh luban_seven_zh
  liu_fei_zh liu_chang_zh lin_xiao_zh lin_xiaomei_zh lin_xiaojun_zh lingling_zh liang_zai_zh
  mianbao_zh xiao_dong_zh nuan_yang_zh kai_yang_zh kai_xin_zh kai_le_zh ji_xin_zh ji_mei_zh
  xiao_ming_zh jiao_yin_zh li_huo_zh gu_jie_zh su_yu_zh gu_yan_zh gao_leng_zh chen_jing_zh
  yin_jie_zh da_yi_zh cancan_zh xiao_man_zh ling_ling_zh wan_jun_zh xiao_nan_zh ayu_id bayu_id
  citra_id dewi_id rizky_id prisma_id phulia_id kyle_id adi_id arif_id ikbal_id han_id chloe_id
  lestari_id bima_id gita_id nabila_id fajar_id hendra_id kirana_id yudi_id sri_id sabila_id
  melati_id siti_id stefani_id ratna_id mega_id annisa_id bella_id sari_id indah_id dhara_id
  aditya_id hindun_id putri_id riris_id rini_id umar_id safina_id shabrina_id shindy_id sigit_id
  oca_id nia_id cesna_id ronan_id elian_id crew_id celeste_id sylvia_id clara_id hugo_id jude_id
  rocco_id tita_id vina_id vio_id yuni_id zahra_id ilham_id andre_id lia_id farida_id wulan_id
  yuli_id rosida_id fera_id krisna_id cahaya_id wahyuni_id kezia_id etta_id wahyu_id kenta_ja
  yusuke_ja takumi_ja oka_ja saki_ja keikotagawa_ja maika_ja erikoh_ja nanase_ja maeda_ja nao_ja
  hiro_ja emi_ja mana_ja keita_ja haruka_ja shota_ja kaori_ja mayu_ja natsuki_ja rina_ja yuto_ja
  chiaki_ja nana_ja moe_ja kanon_ja yuka_ja ryota_ja kaito_ja yosuke_ja sakura_ja ami_ja
  hinata_ja mei_ja nanami_ja tomomi_ja yuko_ja reiko_ja miharu_ja shirou_ja minimi_ja ken_ja
  lily_ja hana_ja aoi_ja poppy_ja bonnie_ja ayumi_ja nanri_ja jiwoo_ko soyeon_ko eunji_ko
  minji_ko shane_ko hyunwoo_ko jaeho_ko minho_ko lim_ko kyoung_ko kangyoo_ko seojin_ko jinwoo_ko
  momo_ko jay_ko in_hwan_ko haneul_ko nari_ko yeonhee_ko miae_ko amir_ms qis_ms haziq_ms naim_ms
  farah_ms nurul_ms izzah_ms aisyah_ms hazeem_ms hashim_ms ham_ms syahira_ms aiman_ms suraya_ms
  syafiq_ms nadia_ms imran_ms wani_ms asira_ms shiilla_ms hasrul_ms malay_ms chatri_th tess_th
  paran_th nopparat_th natcha_th misa_th pim_th kanya_th elle_th duang_th csbusaba_th cake_th
  phoebe_th lydia_th mildred_th valentina_th zara_th iris_th valeria_th angpao_th jonathan_fil
  hervie_fil ed_fil jeamafely_fil annika_fil wumg_vi wu_vi ruan_vi phuong_vi partner_vi huy_vi
  linh_vi ling_vi khanh_vi hong_vi trang_vi ngoc_vi duc_vi khoa_vi sana_ur yilmaz_tr ananya_te
  kiran_te aditi_mr hetal_gu meera_gu sven_de sammy_de stella_de anke_de ingrid_de annie_de
  jessica_de alvaro_es romina_es nico_es mateo_es javier_es rafa_es lucia_es mariano_es paula_es
  marisol_es guillem_es francisc_es emilio_es andres_es dani_es tomas_es gracie_es pablo_es
  ignacio_es angel_es carmen_es beatriz_es gabriel_es rocio_es pilar_es usseau_fr mathieu_fr
  elodie_fr antoine_fr julien_fr maurice_fr camille_fr simone_fr laurent_fr remi_fr cedric_fr
  luca_it matteo_it enzo_it lorenzo_it ksenia_ru silas_ru pavel_ru dmitri_ru irinae_ru oksana_ru
  yuri_ru alina_ru irina_ru ben_ru tamer_ru svetlana_ru amelia_ru grigori_ru vadim_ru vera_ru
  anton_ru amani_sw zuri_sw neema_sw zawadi_sw migu_es_mx marcelo_es_mx leslie_es_mx derek_es_mx
  gomez_es_mx felipe_es_mx renata_es_mx freya_es_mx rosa_es_mx lucy_es_mx marcos_es_mx
  diego_es_mx irene_es_mx cstania_es_mx leon_es_mx mariana_es_mx gustavo_es_mx cesar_es_mx
  joaquin_es_mx itzel_es_mx rosario_es_mx samuel_es_mx karen_es_mx kimberly_es_mx mary_es_mx
  nancy_es_mx rael_pt_br toby_pt_br camila_pt_br mari_pt_br arthur_pt_br sofia_pt_br emma_pt_br
  lola_pt_br elena_pt_br diana_pt_br miles_pt_br vincent_pt_br walter_pt_br sam_pt_br ana_pt_br
  bruna_pt_br rafael_pt_br thiago_pt_br malena_es_ar youssef_ar rmya_ar fatma_ar dina_ar
  karim_ar yasmin_ar rania_ar
`);

/** -1 stands for a random seed, and the adapter leaves it out. */
const seed = { min: -1, max: 2_147_483_647 };

export const falInputRules: readonly RouteInputRule[] = [
  {
    modelIds: [
      'bytedance/seedance-2.0',
      'bytedance/seedance-2.0-fast',
      'bytedance/seedance-2.0-mini',
      'bytedance/seedance-1.0-pro',
      'bytedance/seedance-1.0-pro-fast',
    ],
    source: schema(
      'bytedance/seedance-2.0/image-to-video',
      'prompt is required on every Seedance 2.0 and 1.0 endpoint. It is optional from 2.5.',
    ),
    prompt: { required: true },
  },
  {
    modelIds: ['bytedance/seedance-1.0-pro', 'bytedance/seedance-1.0-pro-fast'],
    operations: ['text-to-video'],
    source: schema(
      'fal-ai/bytedance/seedance/v1/pro/text-to-video',
      'aspect_ratio is one of 21:9, 16:9, 4:3, 1:1, 3:4 and 9:16.',
    ),
    check: ({ aspectRatio }) =>
      aspectRatio === 'auto'
        ? {
            code: 'unsupported_aspect_ratio',
            field: 'input.aspectRatio',
            message:
              'fal cannot pick the aspect ratio for this model. Choose 21:9, 16:9, 4:3, 1:1, 3:4, or 9:16.',
            limit: '21:9,16:9,4:3,1:1,3:4,9:16',
            received: aspectRatio,
          }
        : undefined,
  },
  {
    modelIds: ['google/gemini-omni-1.2-flash', 'google/gemini-omni-1.1-flash'],
    source: schema(
      'google/gemini-omni-flash/v1.2/image-to-video',
      'prompt is required on every Gemini Omni Flash endpoint.',
    ),
    prompt: { required: true },
  },
  {
    modelIds: [
      'xai/grok-imagine-video-1.5',
      'xai/grok-imagine-video-1.5-lite',
      'xai/grok-imagine-video',
    ],
    source: schema(
      'xai/grok-imagine-video/v1.5/text-to-video',
      'prompt is required, with maxLength 4096, on every Grok Imagine Video endpoint.',
    ),
    prompt: { required: true, max: 4096 },
  },
  {
    modelIds: ['minimax/h3', 'minimax/h3-max', 'fal/h3-max-turbo'],
    source: schema('minimax/h3/image-to-video', 'prompt is required on every H3 endpoint.'),
    prompt: { required: true },
  },
  {
    modelIds: ['minimax/h3'],
    source: schema('minimax/h3/reference-to-video', 'duration is an integer from 5 to 15.'),
    check: ({ duration }) =>
      typeof duration === 'number' && duration < 5
        ? {
            code: 'unsupported_duration',
            field: 'input.duration',
            message: 'fal makes MiniMax H3 videos of 5 to 15 seconds. Ask for at least 5.',
            limit: '5..15',
            received: duration,
          }
        : undefined,
  },
  {
    modelIds: ['minimax/h3'],
    operations: ['reference-to-video'],
    source: schema(
      'minimax/h3/reference-to-video',
      'target_audio_url: "Cannot be combined with reference audio."',
    ),
    check: ({ targetAudio, references }) =>
      targetAudio && references?.some(({ type }) => type === 'audio')
        ? {
            code: 'incompatible_combination',
            field: 'input.targetAudio',
            message:
              'fal takes either targetAudio or audio references for MiniMax H3, not both. Leave one of them out.',
          }
        : undefined,
  },
  {
    modelIds: ['minimax/h3-max'],
    operations: ['text-to-video', 'image-to-video'],
    source: schema(
      'minimax/h3-max/text-to-video',
      'duration: "Use at least 2 s with target_audio_url."',
    ),
    check: ({ targetAudio, duration }) =>
      targetAudio && typeof duration === 'number' && duration < 2
        ? {
            code: 'unsupported_duration',
            field: 'input.duration',
            message: 'fal needs a video of at least 2 seconds when targetAudio is set.',
            limit: 2,
            received: duration,
          }
        : undefined,
  },
  {
    modelIds: ['bfl/flux-3-video', 'fal/flux-3-max-video'],
    source: schema(
      'blackforestlabs/flux-3/image-to-video',
      'prompt is required on every FLUX 3 video endpoint.',
    ),
    prompt: { required: true },
  },
  {
    modelIds: ['alibaba/happy-horse-1.1'],
    operations: ['reference-to-video'],
    source: schema(
      'alibaba/happy-horse/v1.1/reference-to-video',
      'prompt is required here and optional on image-to-video.',
    ),
    prompt: { required: true },
  },
  {
    modelIds: ['alibaba/happy-horse-1.1'],
    source: schema(
      'alibaba/happy-horse/v1.1/text-to-video',
      'seed: "Random seed for reproducibility (0-2147483647)."',
    ),
    seed,
  },
  {
    modelIds: ['alibaba/wan-3.0', 'alibaba/wan-3.0-prime'],
    source: schema('alibaba/wan-3.0/text-to-video', 'seed is from 0 to 2147483647.'),
    seed,
  },
  {
    modelIds: ['alibaba/wan-3.0', 'alibaba/wan-3.0-prime'],
    operations: ['reference-to-video'],
    source: schema(
      'alibaba/wan-3.0/reference-to-video',
      'file_url: "Document URL to base the video on. Requires enable_thinking=true."',
    ),
    check: ({ thinking, references }) =>
      thinking === false && references?.some(({ type }) => type === 'document')
        ? {
            code: 'incompatible_combination',
            field: 'input.thinking',
            message:
              'fal reads a document only with thinking turned on. Set thinking to true, or leave it out.',
          }
        : undefined,
  },
  {
    modelIds: ['alibaba/happy-wan'],
    operations: ['video-extend'],
    source: schema(
      'alibaba/happy-wan/extend-video',
      'reference_video_urls is the only field for references.',
    ),
    references: { image: 0, audio: 0 },
  },
  {
    modelIds: ['kling/kling-4.0', 'kling/kling-4.0-flash'],
    operations: ['reference-to-video', 'video-edit'],
    source: schema(
      'kling/v4/reference-to-video',
      'An element has one frontal_image_url and up to 3 reference_image_urls.',
    ),
    elementImages: { min: 1, max: 4 },
  },
  {
    modelIds: ['kling/kling-4.0'],
    operations: ['text-to-video', 'image-to-video', 'reference-to-video'],
    source: schema('kling/v4/text-to-video', 'multi_prompt[].prompt has maxLength 512.'),
    shotPromptMax: 512,
  },
  {
    modelIds: ['kling/kling-4.0'],
    operations: ['image-to-video'],
    source: schema(
      'kling/v4/image-to-video',
      'middle_image_urls: "Ordered keyframes between the first and last frames". There is no field for a position.',
    ),
    check: ({ keyframes }) =>
      keyframes?.some(({ at }) => at !== undefined)
        ? {
            code: 'unsupported_argument',
            field: 'input.keyframes',
            message:
              'fal places Kling keyframes in the order of the list and takes no position. Leave out at, and use firstFrame and lastFrame for the start and the end.',
          }
        : undefined,
  },
  {
    modelIds: ['kling/kling-4.5-preview'],
    operations: ['image-to-video'],
    source: schema(
      'kling/v4.5-preview/image-to-video',
      'prompt: "Required when end_image_url is set, otherwise optional."',
    ),
    check: ({ lastFrame, prompt }) =>
      lastFrame && !prompt?.trim()
        ? {
            code: 'required_argument',
            field: 'input.prompt',
            message: 'fal needs a prompt when lastFrame is set for this model.',
          }
        : undefined,
  },
  {
    modelIds: ['xai/grok-imagine-image-2.0'],
    source: schema('xai/grok-imagine-image/v2.0/text-to-image', 'prompt has maxLength 8000.'),
    prompt: { max: 8000 },
  },
  {
    modelIds: ['fal/qwen-image-3'],
    source: schema(
      'alibaba/qwen-image-3/text-to-image',
      'prompt has maxLength 5000, negative_prompt has maxLength 500, and seed is from 0 to 2147483647.',
    ),
    prompt: { max: 5000 },
    negativePromptMax: 500,
    seed,
  },
  {
    modelIds: [
      'google/nano-banana-3',
      'google/nano-banana-pro',
      'google/nano-banana-2',
      'google/nano-banana-2-lite',
    ],
    operations: ['text-to-image'],
    source: schema('google/nano-banana-3', 'prompt has minLength 3.'),
    prompt: { min: 3 },
  },
  {
    modelIds: ['google/nano-banana-3', 'google/nano-banana-pro', 'google/nano-banana-2'],
    operations: ['image-edit'],
    source: schema('google/nano-banana-3/edit', 'prompt has minLength 3.'),
    prompt: { min: 3 },
  },
  {
    modelIds: ['google/nano-banana-2.1'],
    source: schema('google/nano-banana-2.1', 'prompt has minLength 3 and maxLength 50000.'),
    prompt: { min: 3, max: 50_000 },
  },
  {
    modelIds: ['google/nano-banana-3'],
    operations: ['image-edit'],
    source: schema(
      'google/nano-banana-3/edit',
      'image_size: "masked edits always keep the dimensions of the base image."',
    ),
    check: ({ mask, aspectRatio }) =>
      mask && aspectRatio && !['source', 'auto'].includes(aspectRatio)
        ? {
            code: 'incompatible_combination',
            field: 'input.aspectRatio',
            message:
              'fal keeps the size of the first reference image when there is a mask. Leave aspectRatio out, or leave the mask out.',
            received: aspectRatio,
          }
        : undefined,
  },
  {
    modelIds: [
      'minimax/h3-image',
      'minimax/h3-image-highspeed',
      'bfl/flux-3-image',
      'bfl/flux-3-klein',
    ],
    source: schema('blackforestlabs/flux-3/text-to-image', 'enable_prompt_expansion is a boolean.'),
    check: ({ promptExpansion }) =>
      typeof promptExpansion === 'string' && !['none', 'disabled'].includes(promptExpansion)
        ? {
            code: 'invalid_value',
            field: 'input.promptExpansion',
            message:
              'fal can only turn prompt expansion on or off for this model. Set promptExpansion to true or false.',
            limit: 'true,false',
            received: promptExpansion,
          }
        : undefined,
  },
  {
    modelIds: ['bytedance/seedream-4.5', 'bytedance/seedream-4.0'],
    source: schema(
      'fal-ai/bytedance/seedream/v4.5/text-to-image',
      'width and height have a maximum of 14142.',
    ),
    check: ({ size }) =>
      size && Math.max(size.width, size.height) > 14_142
        ? {
            code: 'invalid_value',
            field: 'input.size',
            message:
              'fal makes images with sides of up to 14,142 pixels for this model. Choose a smaller size.',
            limit: 14_142,
            received: `${size.width}x${size.height}`,
          }
        : undefined,
  },
  {
    modelIds: ['minimax/speech-02-hd'],
    source: schema('fal-ai/minimax/speech-02-hd', 'text has maxLength 5000.'),
    prompt: { max: 5000 },
  },
  {
    modelIds: ['xai/grok-tts'],
    source: schema('xai/tts/v1', 'voice is a closed list.'),
    voices: { names: grokVoices, pattern: loosely(grokVoices) },
  },
  {
    modelIds: ['bytedance/seed-tts-3.0'],
    source: schema('bytedance/seed-tts/v3', 'voice is a closed list.'),
    voices: {
      names: seedVoices,
      // The adapter gives BytePlus IDs the name that fal has for them, and refuses the others.
      pattern: loosely(seedVoices, '\\w+_bigtts'),
      hint: 'The end of the name is the main language of the voice.',
    },
  },
  {
    modelIds: [
      'elevenlabs/eleven-v4',
      'elevenlabs/eleven-v4-turbo',
      'elevenlabs/eleven-v3',
      'elevenlabs/multilingual-v2',
      'elevenlabs/turbo-v2.5',
    ],
    source: schema(
      'elevenlabs/tts/eleven-v4',
      'voice is one of 22 preset names "or an ElevenLabs voice ID ... Other names are rejected." We send the ID for Bella and Harry, which are not among the 22.',
    ),
    voices: {
      names: elevenLabsVoices,
      // An ElevenLabs voice ID has 20 letters and digits.
      pattern: loosely(elevenLabsVoices, '[a-z0-9]{16,}'),
      hint: 'You can also send an ElevenLabs voice ID.',
    },
  },
  {
    modelIds: ['tripo/tripo-h3.5'],
    source: schema(
      'tripo3d/h3.5/text-to-3d',
      'Standard geometry caps faceCount at 2,000,000; high geometry allows up to 5,000,000.',
    ),
    seed,
    check: ({ faceCount, geometryQuality }) => {
      const maxFaces = geometryQuality === 'high' ? 5_000_000 : 2_000_000;
      if (faceCount !== undefined && (faceCount < 1_000 || faceCount > maxFaces)) {
        return {
          code: 'invalid_value',
          field: 'input.faceCount',
          message: `fal Tripo H3.5 ${geometryQuality === 'high' ? 'high' : 'standard'} geometry supports faceCount from 1,000 to ${maxFaces.toLocaleString('en-US')}. Lower faceCount${geometryQuality === 'high' ? '' : ' or set geometryQuality to high'}.`,
          limit: `1000..${maxFaces}`,
          received: faceCount,
        };
      }
      return undefined;
    },
  },
  {
    modelIds: ['tripo/tripo-h3.1'],
    source: schema(
      'tripo3d/h3.1/text-to-3d',
      'Standard geometry caps faceCount at 1,500,000; high geometry allows up to 2,000,000.',
    ),
    seed,
    check: ({ faceCount, geometryQuality }) => {
      const maxFaces = geometryQuality === 'high' ? 2_000_000 : 1_500_000;
      if (faceCount !== undefined && (faceCount < 1_000 || faceCount > maxFaces)) {
        return {
          code: 'invalid_value',
          field: 'input.faceCount',
          message: `fal Tripo H3.1 ${geometryQuality === 'high' ? 'high' : 'standard'} geometry supports faceCount from 1,000 to ${maxFaces.toLocaleString('en-US')}. Lower faceCount${geometryQuality === 'high' ? '' : ' or set geometryQuality to high'}.`,
          limit: `1000..${maxFaces}`,
          received: faceCount,
        };
      }
      return undefined;
    },
  },
  {
    modelIds: ['hyper3d/rodin-2.5-fast'],
    source: schema(
      'fal-ai/hyper3d/rodin/v2.5/text-to-3d/fast',
      'Fast prototyping tier caps faceCount at 20,000 faces.',
    ),
    seed,
    check: ({ faceCount }) =>
      faceCount !== undefined && (faceCount < 2_000 || faceCount > 20_000)
        ? {
            code: 'invalid_value',
            field: 'input.faceCount',
            message:
              'fal Rodin V2.5 Fast supports faceCount from 2,000 to 20,000. Lower faceCount or switch to hyper3d/rodin-2.5.',
            limit: '2000..20000',
            received: faceCount,
          }
        : undefined,
  },
  {
    modelIds: ['microsoft/trellis-2'],
    source: schema(
      'fal-ai/trellis-2',
      'decimation_target accepts 5,000 to 2,000,000 faces; seed accepts 0 to 2,147,483,647 across image-to-3d and 3d-retexture.',
    ),
    seed,
    check: ({ faceCount }) =>
      faceCount !== undefined && (faceCount < 5_000 || faceCount > 2_000_000)
        ? {
            code: 'invalid_value',
            field: 'input.faceCount',
            message:
              'fal TRELLIS 2 supports faceCount from 5,000 to 2,000,000. Adjust faceCount within that range.',
            limit: '5000..2000000',
            received: faceCount,
          }
        : undefined,
  },
  {
    modelIds: [
      'tencent/hunyuan-3d-3.1-pro',
      'hyper3d/rodin-2.5',
      'hyper3d/rodin-2',
      'speridlabs/idol',
      'speridlabs/idol-max',
      'vast/eden-live-14b-game',
      'vast/eden-live-5b-game',
      'minimax/h3-max-director',
      'minimax/h3-max-reference-director',
    ],
    source: schema(
      'fal-ai/hunyuan-3d/v3.1/pro',
      'fal 3D and interactive world endpoints accept signed 32-bit integer seeds up to 2,147,483,647 (-1 omits seed for random).',
    ),
    seed,
  },
];
