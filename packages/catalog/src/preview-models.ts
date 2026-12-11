import type {
  Model,
  ModelProvider,
  ModelSeries,
  PreviewModelSeries,
} from '@media-router/contracts';

export const DEFAULT_PREVIEW_MEDIA_BASE_URL = 'https://media.opengen.dev';

function stripTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) end -= 1;
  return value.slice(0, end);
}

function stripLeadingSlashes(value: string): string {
  let start = 0;
  while (start < value.length && value.charCodeAt(start) === 47) start += 1;
  return value.slice(start);
}

/**
 * Resolves a relative preview media path (e.g. `previews/kling-4.5/v1/...`) against a
 * configured public CDN or local preview base URL.
 */
export function resolvePreviewMediaUrl(
  relativePath: string,
  baseUrl: string = DEFAULT_PREVIEW_MEDIA_BASE_URL,
): string {
  const cleanBase = stripTrailingSlashes(baseUrl.trim()) || DEFAULT_PREVIEW_MEDIA_BASE_URL;
  const cleanPath = stripLeadingSlashes(relativePath.trim());
  return `${cleanBase}/${cleanPath}`;
}

const KLING_45_PREFIX = 'previews/kling-4.5/v1';

const rawPreviewModelSeries: Array<Omit<PreviewModelSeries, 'companyId'>> = [
  {
    id: 'kling/kling-4.5',
    providerId: 'kling',
    name: 'Kling 4.5 Preview',
    badgeLabel: 'Preview',
    status: 'preview',
    apiAvailability: 'coming-soon',
    modality: 'video',
    tagline:
      'Next-generation multi-shot cinematic video preview with synchronized speech & diegetic audio, up to 45s continuity, and 480p-to-1080p draft upgrade.',
    description:
      'Kling 4.5 Preview showcases Kling AI’s upcoming video architecture across 12 curated previews spanning 24-shot action VFX, 45-second narrative arcs, single-take camera blocking, restrained acting with bilingual speech, bold stylized animation, and one-sentence prompts. Public API endpoints and pricing are not yet published.',
    availabilityNote:
      'API Coming Soon — Kling 4.5 Preview is not yet available through OpenGen REST, MCP, or Playground execution routes, and official API pricing has not been announced. Use Kling 4.0 or Kling Image 4 for live production requests today.',
    watermarkNotice:
      'All showcase videos and posters carry the official KlingAI 4.5 Preview top-right watermark per Kling AI’s preview media guidelines. External creator showcases retain mandatory author attribution.',
    observedOperations: ['text-to-video', 'image-to-video', 'reference-to-video'],
    observedCapabilities: [
      {
        label: 'API & execution status',
        value: 'Preview only — API coming soon',
        note: 'Not yet listed in GET /v1/models, MCP find_models, or Playground generation routes.',
      },
      {
        label: 'Published API pricing',
        value: 'TBA (not announced)',
        note: 'OpenGen never estimates or fabricates unannounced rates; published tariffs will appear here when official routes launch.',
      },
      {
        label: 'Observed clip durations',
        value: '11.8s – 45.0s (single clip)',
        note: 'Verified across single-take continuous shots (18s–25s) and scripted multi-shot narratives (up to 45.04s).',
      },
      {
        label: 'Observed resolutions & workflow',
        value: '480p draft & 1080p native / upgraded',
        note: 'Includes an explicit 480p draft → 1080p upgrade showcase preserving motion and shot layout.',
      },
      {
        label: 'Observed aspect ratios & frame rate',
        value: '21:9 anamorphic, 16:9 widescreen, 4:3 academy · 24 fps',
        note: 'Preserved verbatim without cropping across all 12 curated showcase streams.',
      },
      {
        label: 'Observed input workflows',
        value: 'Text-to-video, first-frame image-to-video, multi-asset reference',
        note: 'Demonstrates single-sentence prompts, 24-shot timecoded scripts, first-frame locks, and 5-asset reference sheets.',
      },
      {
        label: 'Observed audio generation',
        value: 'Synchronized English & Mandarin dialogue, diegetic SFX, or SFX-only',
        note: 'All 12 curated preview clips include native synchronized audio tracks.',
      },
    ],
    featuredCaseSlug: 'volcano-duel',
    categories: [
      {
        id: 'action-vfx',
        label: 'Action & VFX',
        description:
          'Multi-shot combat choreography, luminous VFX trails, and 480p-draft-to-1080p resolution upgrades.',
      },
      {
        id: 'narrative-camera',
        label: 'Narrative & Camera',
        description:
          'Long-horizon 45-second storytelling and unbroken 25-second handheld first-person blocking.',
      },
      {
        id: 'character-acting',
        label: 'Character Performance',
        description:
          'Subtle facial micro-expressions, synchronized English & Mandarin speech, and disciplined whip-pan timing.',
      },
      {
        id: 'stylized',
        label: 'Stylized & Animation',
        description:
          'High-contrast 2D graphic motion design with crisp held drawings and rhythmic wipe transitions.',
      },
      {
        id: 'simple-prompts',
        label: 'Simple Prompts',
        description:
          'Single-sentence natural-language prompts requiring zero camera jargon or shot lists.',
      },
      {
        id: 'creator-highlights',
        label: 'Creator Highlights',
        description:
          'Community creator pieces testing physical constraint locks and multi-reference comedic storytelling.',
      },
    ],
    showcase: [
      {
        slug: 'volcano-duel',
        title: 'Volcano Lightsaber Duel',
        categoryId: 'action-vfx',
        summary:
          '30-second, 24-shot anamorphic live-action lightsaber duel from a single first frame — opening with a spoken English line, telekinetic boulder split, and shot-reverse-shot climax.',
        operation: 'image-to-video',
        promptLanguage: 'zh',
        prompt:
          '火山口师徒对决｜30秒真人电影视频生成提示词  【首帧与节奏】  30秒，约21:9横画幅，每秒24帧，正常速度。图1是唯一首帧，沿用原图的地平线、人物比例和飞船位置。右侧白衣卷发徒弟背对镜头，朝向倾覆的旧飞船，右手红剑已亮，剑尖朝下，照红脚旁一小片火山灰。左侧黑岩空地和前景皱起的熔岩壳保留。师傅起初在左侧画外，第一只进入画面的黑靴建立她与镜头的距离。  前五秒蓄势。师傅点亮黄剑，摘下兜帽说完唯一一句英文，徒弟听完才转身。第5秒切正侧全身双人景，第二把红剑亮起，师傅率先奔袭。动作参考《突袭》的贴身跟拍与《浪客剑心》的长距离奔跑、急停和回身。第一轮交锋密而脆，中段巨石离地时短暂收声，徒弟劈石穿尘后，两人间的距离越来越短。最后一次下劈落成持续的重压，以徒弟和师傅的正反打收尾。  【人物与光剑】  师傅是四十多岁的白人女性，中等身量，肩背紧实，浅肤色，脸略长，颧骨清楚，灰绿色眼睛。深棕近黑的侧分短直发一边收在耳后，另一边有一缕灰白发梢落到颧骨。穿黑色罗纹高领、束腰内袍、宽黑裤和软底黑布靴。灰褐色粗麻罩袍垂到膝下，浅色拼布下摆磨毛，肩背连着宽深的软兜帽。开场帽沿遮眉，第二镜左手褪帽后，兜帽始终堆在肩背。右腕缠暗红布带，留一小截布尾。急转时灰袍比身体慢半拍才扬起，停步后衣摆仍有余势。  师傅的普通黄色光剑约一米长，磨旧的深灰金属柄，窄银发射环，圆钝直刃，淡金近白的芯，明黄色外沿。剑柄能容下双手。她先右手单持，下腰起身后左手才合上同一剑柄。召石时左手松开。终局仍是右手握黄剑，空出的左掌以念力苦撑另一支红刃。  徒弟是二十岁出头的东亚男青年，高挑精瘦，暖肤色，深褐色眼睛，蓬松黑卷发盖过眉弓和耳后，额前两绺逐渐被汗黏住。象牙白高领针织衫外罩米白无袖交襟长衣，本色腰带，开衩下摆，浅沙色宽裤和腕带，灰白布靴。第一轮裤脚蹭黑，劈石后右肩与衣领落灰，最后鼻翼旁留一道汗水冲出的浅痕。他认得师傅的动作，偶尔漏出从前练习时的神情，下一次握紧剑柄时，牙关又咬了回去。  徒弟左右手各持一把独立红色单刃光剑，刃长约一米，白热细芯，猩红外缘。右手枪灰剑柄有两道凸棱，左手柄口镶一道细银边。首帧右剑亮着，左手未点亮的短柄被衣褶遮住。第三镜从正侧看见左手亮剑，随后两柄始终各自连着一只手。转身时近手、远手各走一道可辨的弧，交锋时场内共三支亮刃。  【战场与实拍质感】  飞船位于右后，灰白楔形机鼻指向左下，蓝灰与铁橙漆带褪色，断翼露出“07”和裸管。两人从机鼻前的空地打到左侧黑岩脊，再落到较低的平地。平地左后是一堵高过肩膀的玄武岩断壁，右缘的三角缺口在中段宽景中可见，最后卡在师傅肩后。大部分镜头师傅居左、徒弟居右，错身时用同侧全身景看清换位。  机鼻与岩壁之间半埋着一块熔岩巨石，宽过双肩，立起齐胸。一端圆钝，另一端有三道凹痕，冷黑外壳上有一条弯曲的暗橙裂缝。第三镜就让它出现在中景。受念力牵引时先刮地再悬空，转向徒弟才加速，劈开后两半沿原方向错开。大半块落在低处平地，小半块撞到岩脊。  灰天漫射光保留肤色和衣料纹理，岩缝透出低位暗橙反光。远处熔岩间歇喷起，火团落回地沟。薄灰贴地向左漂，白色蒸汽翻卷，山壁后的深色烟移动更慢。热浪扭曲远处机翼和岩柱直边，人物合焦时眼睛、发丝依旧清晰。劈石时橙色断面照亮徒弟，岩壁前换成近处的剑刃与火星照脸。  第一镜固定，第二镜起肩扛手持。24至32毫米宽景交代脚下距离，32至40毫米近身跟拍，65至85毫米留给眼睛、牙关和最终正反打。摄影师落脚有起伏，刹住后机器仍往前送一点。人物突然冲近可以短暂出焦或跑出构图，跟焦要有可见的落点。下腰、奔袭、双剑转身各用一个宽景拍清。高速转剑时剑柄清楚、剑尖带短弧，收势时拖影消失。一次碰撞只响一声，正在下落的火星跨镜延续。  【逐镜连续时间轴】  01｜0.00—2.25秒｜贴地固定广角，从远处的白衣拉焦到近处的黑靴 按图1静置半秒，巨大的机鼻前只有徒弟一个白色背影。徒弟的白色后领和卷发外缘合焦，右手红剑原地亮着，右脚边的红色反光随薄烟经过轻轻变暗。他站着听，左肩有极小的一次上提。左下角随即伸进一只虚焦的黑靴，靴尖停在原图前景一道隆起的岩纹旁，鞋底一落，挤出三两粒黑石子。机位锁定。让焦点从他的衣领越过机鼻前的灰地，拉回她的鞋边和垂到鞋旁的粗麻袍角。近处布边清楚的一瞬，徒弟和飞船仍保留可辨认的轮廓。师傅右腕和金属短柄垂入左前景，黄刃沿斜线展开，第一下黄光落在黑岩的凸缘上。剑的远端朝画面中央伸，黄剑、远处脚边的红光、两人之间空出来的石地都能看见。师傅头脸始终在镜头上方。切在黄剑的嗡声由高转稳的瞬间。  02｜2.25—5.00秒｜师傅面部特写，左手褪下兜帽，说唯一一句英文 硬切到师傅四分之三正面的近距离特写，取到额头、肩头和左手。她面向画面右侧的徒弟。兜帽前缘在眉眼间投下一道暗影，黄剑还握在画框下面的右手里，从右腕附近反上来的一点金黄让观众认出剑的位置。她举起空着的左手，指尖捏住左额角那点粗布，顺着头顶往后一褪。她看着徒弟，边褪帽边轻声说出那句话。“My child, I have to do this.” 喊他时双眼刚从帽影里露出，停半口气，后半句一口说完。帽子落回肩背，压住一截围巾，侧分的短发散下来，那缕灰白发梢轻擦过颧骨。焦点先抓粗布的毛边，顺着帽边向后退的瞬间交给近眼，再把整张嘴留在可读的焦深里。她说完闭嘴，左手仍在落下，右肩已前移。尾音落下，靴底压实脚下的灰。  03｜5.00—6.50秒｜正侧全身双人景，左剑亮起、徒弟转身、师傅起跑 硬切到两人连线的正侧面，摄影机离开他们几步远，约28毫米，脚和头都留在画里。左侧是刚放下兜帽的师傅，右侧是仍朝飞船、背向她的徒弟。两人之间那块开阔灰地足够跑几步。徒弟右手红剑朝下，靠机鼻的左手从衣褶旁露出。左手第二个短柄在镜头里点亮，红刃从发射口伸至全长，机鼻侧面于是出现第二条红反射。徒弟沿着这条新亮起的剑光转过身，白衣前襟翻向摄影机，两把红剑一前一后在身体轮廓两侧画出高低不同的弧线。镜头看清他由背面转到侧脸，最后正对师傅。与此同时，左边的师傅已经起跑，第一步把灰袍带离地面，第二步让黄剑与她的身影一起向右掠过黑岩。转身与奔袭始终同框。切前两人脚下的空地只剩一大步，三把剑仍分开可数。  04｜6.50—7.75秒｜侧前方奔袭突刺，黄光首先闯进双红之间 从机鼻下方看师傅最后两步奔袭。镜头在徒弟靠近我们的白袖外侧，师傅从较远处奔进来，灰袍在她后方拖成一块有体积的深色。黄剑一开始只是一点迎面靠近的金亮，等摄影机向侧边让开，角度一变，才能看清那是一整条向前突进的黄刃。师傅右手单持，一记奔袭突刺干脆落在两人中间的空处。徒弟侧身掠开半个身位，刚转过来的右剑与黄光斜着一碰，左剑仍在另一侧运行，第二抹红光从画面边缘追上第一次碰撞。让第一下接触扎实短促，肩膀、剑身和衣袖同时微震。摄影机只来得及跟住师傅的脸半拍，她的脸就冲出了清晰范围。焦点回到徒弟刚被照亮的近侧脸，看见他牙关一收。切在师傅前移的脚步尚未落稳时。  05｜7.75—8.50秒｜低位横移，两双靴子的方向立刻分开 切到离地约一靴高的位置。人物的上半身在画外，先看见黑靴沿上一镜奔袭的方向多跨半步，随后鞋尖转进近前景。与此同时白靴贴着较远的岩纹向旁边掠开，白长衣的开衩被速度分成两片，露出紧随而来的另一只鞋。两人的脚在不同景深里错过去，给下一镜腾出下腰的空间。一粒黑石刚被黑靴踢起，白靴便已从它后方经过，还没落地，两个身影都快要走出画面。镜头低位托持，摄影师身体侧移稍慢，焦点在前景滚动的小石上停了两三帧。岩面先出现极细的黄反光，随后一道长红光贴着岩纹的高处扫过。听见红剑从近处掠过去的声音才切，留下衣角和浮灰还在朝两人转向前的方向飘。  06｜8.50—9.75秒｜横向全身，下腰从红弧下穿过 切回同侧略低的全身景，徒弟在画面右侧转回去，先前掠出边缘的红剑横着回来，第二条红光在更远、更高的位置跟进。师傅的脚已经在上一镜踩实，正好在这两条弧线靠过来时整个上身向后仰下去。头发先脱离脸颊，灰袍前襟扬起，腰背形成一条清楚的弧，黑靴、后仰的脸、贴着她上方掠过的剑在同一画面里。保持演员与红刃之间一道可见的黑色空隙。红光从她眉骨亮到耳侧，又从落后的发梢上一掠而过。师傅右手的黄剑随身形压低，从画面近侧带出一段低弧。近处红剑已经掠过，远处那一支还在回旋。师傅靠既有的奔跑动势从低处弹起，镜尾把黄光带回画面中腰。摄影机忍住上摇，完整保住下腰最低点和起身的前几帧，风擦过她兜帽的声音贴着人走。  07｜9.75—10.50秒｜师傅反应特写，惊一下，继而迎着他起身 承接她上半身弹起的高度变化，切一个肩膀以上的近景。开头只有她后方的一段舱壳接缝是清楚的，她的眼睛从画面下缘突然升进来，摄影师把机器抬晚一点，焦点才从金属线追回灰绿色瞳孔。她被方才擦身的红光惊得眨了一次眼，一口气从张开的嘴唇间出去，紧跟着眉尖收住，整张脸朝徒弟方向迎过去。这个眼神里有一瞬认出了徒弟惯有的转身节奏。她没有等他再来，自己的右肩已经沿上一镜的黄弧送出去。近处红光退下后，灰天还原她脸上的真实肤色，眼角那一点受惊的水光留着。镜头切在她视线重新清楚地钉住徒弟的位置上。下一镜接住她起身的这口气。  08｜10.50—11.75秒｜近侧中全景，单手回旋自然接成双手回攻 从她的眼神切到略靠近身体侧面的中全景。起镜能看见师傅右手还单持黄剑。下腰留下的那条低弧随着她起身，绕到深色岩柱前面，现在变成一条完整可读的金黄上行弧。她的左手趁剑柄回到画面中部的瞬间，明确合上同一个柄，拇指和手背在暗袍前亮出轮廓。前半道剑光轻而快，第二只手合上以后，肩背的灰布突然绷直，黄光另一半圆弧更宽，整个人随这次回攻前移。徒弟原本左右轮流逼近的两支红剑被迫在影像上分开，前面一支跟黄光撞出几点火星，后面一支在远处绕回。他自己的白靴由进变退，第一次把机鼻前的地面让给她。摄影机追着握柄经过中线，稍落后一点再扩大构图，直到看见徒弟的后脚敲到凸起的岩脊。  09｜11.75—12.75秒｜徒弟的脸，短暂的熟悉感转成狠意 从白靴碰岩声切到徒弟近景，镜头在他胸口稍下方，师傅的灰肩在左边缘虚虚占一小块。他正向后让，脸离开预先对好的位置，焦点先落到白色高领上被汗粘住的一粒灰，然后追上他的眼睛。他确实看清了师傅刚才的动作，嘴唇无意识地分开一点，像当年练习时等着她点一下头。师傅的黄光却还在往这里来。那一点熟悉的神情随即收掉，上唇轻抖，鼻翼张开，牙关从一侧咬紧，视线重新追到她身上。把这个变化压在一次很短的吸气里，右脸被自己的红剑照亮时，他已经决定再冲一次。镜头最后几帧他突然朝摄影机方向近了半步，眼睛从焦点里冲出去，清楚的只剩他身后晃动的飞船蒙皮。沿这次出焦切进宽景。  10｜12.75—14.25秒｜斜侧广角，双剑带着徒弟沿岩脊长距离奔袭 起镜给整条黑岩肋和两人的全身，画面左下角有低处平岩，三角缺口的岩壁在更远的左后。徒弟从右向左沿着机鼻前那段缓坡奔起，第一步还在灰白机身的反光里，几步以后白衣已经衬上全黑的岩面。右手红剑在身侧转回，沿着奔跑方向拉成一条迎向师傅的突刺直线，左手红剑在身后稍低的位置带过一段弧。他转过残骸尖端时，左剑才随白色衣摆转到外侧。两把剑轮流在黑背景里显形，能连续分辨他的两只手。师傅双手握黄剑迎上半步，两道颜色猛地会合，随即她从摄影机近侧弯出一道弧，让他的白衣直冲过去。摄影师在岩脊旁跟跑，近处黑纹飞快往后退，远处烟柱几乎不动。宽景同时留住徒弟的跑程与师傅绕向前景的去向。把切点放在红剑尖跑出画框的一瞬。  11｜14.25—15.00秒｜人物冲出画面，把短暂的空处留给热浪 近机位贴地往上看，先到的是那把红剑的光，随后徒弟的白色衣角从画面近处一闪而过。镜头跟着往左甩，追晚了，他整个人出了画，留下的构图里只有被照过的岩棱、一缕迟到的浮灰，以及在热浪中轻轻变形的断翼。空两三帧就够，能听见他在画外停住的脚步。摄影师转回一点，在近侧画边重新找到师傅的黑靴，她已经沿弧形路线踩上岩肋靠左的一头。她停下时左脚旁几颗碎渣自己轻轻滚动，只有它们滚向了与风相反的方向。黄刃仍亮着，她的左手正在松开剑柄。焦点留在逆风滚动的碎渣上，接巨石离地。  12｜15.00—16.25秒｜较宽侧景，师傅以左手把巨石从地面吸过来 重新交代位置，师傅在画面左边靠近前景，徒弟在右边刚转回来，两人斜前方那块黑壳橙缝的熔岩大石夹在景深中层。师傅把黄剑收在右侧，空出的左手朝石头张开。先让一串小岩屑跳起来，逆着风滚向她的掌心方向，再让巨石靠地的那一面艰涩地犁过黑灰，露出原来压在底下的一块湿亮橙黑色印迹。石头一角先离地，另一个角在岩面拖出一道弯痕，尘土从它下方喷出，整块石头才彻底悬空并向她靠近。在石头刚离开地面时，师傅下垂的兜帽也被吸起来一点，徒弟的白衣却受远处山风吹向另一边。她的空手、巨石与徒弟保持同框。师傅继续看着徒弟，只有眼珠很快地掠向石头一次，确认它已经进入自己身侧的空处。  13｜16.25—17.25秒｜巨石经过师傅身侧，折向徒弟飞出去 机位在师傅肩侧向前看，大石已经离地，斜向她靠近，一到她左手前方就填掉小半幅画面。由于它实在太近，焦点从掌纹滑到带三道凹痕的硬壳，橙色裂纹里有一小块炽亮的熔体随转动才露出来。她向徒弟所在的方向送出左掌，那块石头的运动在画面里拐了一道清楚的弯，随即加速远离她，砸向右侧白衣身影。近处的碎灰给它拖出短短一截尾迹，石头经过时带起她的鬓发，随后头发落回脸颊。摄影机随石头侧摇，经过近处时下意识后闪。石块外缘刚经过画面中央，就把焦点从石面送到它后方的徒弟。他没有后退，突然收紧的瞳孔里出现疾速变大的橙色反光，两支红剑还一左一右留在他身上。切在巨石几乎遮到他白衣的瞬间。  14｜17.25—18.50秒｜徒弟迎面劈开熔岩巨石，看见一整块变成两半 斜侧低机位，同时取到整块石头和徒弟膝盖以上的身体。巨石从左向右飞来。在前几帧，巨石还是一整块，黑壳上的旧橙缝可以认出来。徒弟右手红剑迎过去，猩红剑尖在黑壳前一闪，落下一道与旧裂纹角度不同的明亮切线。左手仍旧拿着另一把红剑，在他身体外侧留出独立的红色轮廓。沿着新切线先开一指宽的缝，里面露出热橙近金的断面，随后岩块在飞行中分成两半。它们依着原来的去向，从他身前一近一远错开，大块压低往平地里侧去，小块翻着壳往岩肋旁飞。能在两半之间看见他的脸从黑暗进到橙光里，再看见他的右手红刃走完整个行程。镜头被近半块石头逼得略略一缩，保留一声极近的开裂声和几点打亮卷发的火屑。切在徒弟向裂口跨出的那一步。  15｜18.50—19.25秒｜师傅看见石头裂开，第一次迟疑 师傅从较远一侧看向画面右方，近景中她的左手还维持着送出石头之后的张开姿态。刚才还把她半边脸照亮的一整片橙光，忽然分成两道朝相反方向滑走的亮边。瞳孔里两点火光随即散掉，紧接着从它们中间冒出徒弟红剑更细的一点亮色。让她眼皮一跳，有一点灰落在下睫毛上，她眨了一下，眼睛马上又睁开去确认远处那道白影。嘴角微动，像从前想喊他的名字，这次仅有一口急促的吸气。她收回左手，抬肩把黄剑带回，机器刚把焦点从掌缘移回她眼睛就切。留在她脸上的最后一点橙光，要在下一镜人物背后的两块断面上找到来源。  16｜19.25—20.50秒｜从断面后冲出，两把红剑一前一后回到战斗 硬切到低处平地看过去。大半块熔岩先砸落在镜头偏里的地面，跳起一小下，接着滚出半圈，断面朝上还在发亮。小半块的落地声稍晚，从岩肋那边传来。徒弟的白靴从两块石头留下的通道跨进，断面逆光勾出白衣的轮廓，他径直冲出尘壁。先看见的是额前沾灰的黑卷发，再看见右手红剑从低处转上来，随即另一把红剑在他远侧从肩线外经过。剑的运动掠走一层浮灰，右肩的白布已经染暗。肩扛机往后撤，眼睛一度虚掉，焦点在他下一步踏上低处平岩时追回来。表情延续上一轮咬紧的牙，这时上唇的肌肉更紧，连看一眼自己刚劈过的石头都没有。镜头最后，让左侧边缘露出师傅已重新举起的黄色。  17｜20.50—21.75秒｜肩高横跟，两人同时向前，三道剑光转出不同的圆弧 师傅从左边越下岩肋，落到低处平岩时黄剑已经单手转起来。徒弟从右边那片刚散开的黑尘里过来，带头的是一道红弧，后一道红弧从相反的倾角跟进。他们在裂石旁相遇，师傅接着下落的冲势把黄色从高处带到侧面，徒弟的一把红剑跟她碰出一声脆响，另一把红剑仍连着身体的旋转从后方赶到。她抢回半步，黄光随灰袍转回来，他们之间的位置在一眨眼里缩小、拉开、又合上。短焦肩扛机贴着两人后撤，绕过半块巨石，黑壳圆边掠过画框下沿。第一次剑响在镜头前，第二次发生在一块飞起的灰衣角后面，观众能从被点亮的布纹读到那次交锋。结尾拉开一小段距离，看见师傅刚落地的黑靴与冲过来的白靴全在同一平面。  18｜21.75—22.50秒｜贴在徒弟肩外看师傅，保留两人的半拍对视 徒弟近处的白肩和一小片被热灰打脏的衣领占右前景，灰衣师傅在画面左中部，一根发丝斜着贴在鼻梁边。进这一镜时两人的手还在动，剑尖的嗡声从镜头两边错过去。她竟然在这么快的动作里找到了他的眼睛，他也在转身的空隙里有半拍看回来。焦点沿着二人之间那道短距离，从徒弟近眼的边缘交到师傅的瞳孔，真正清楚的时间只够看出她认出了那个熟悉的孩子。下一瞬徒弟的白肩再次抬高，擦过画面一角。她脸上的神情随即变硬，鼻翼动一下，先把黄剑送出了画面。两人的剑仍在走，背景火星继续下落。镜头不等两个人都重新合焦就切，让下一个全身景交代她这一剑落在了哪里。  19｜22.50—23.75秒｜逆光全身，徒弟侧身低掠，双红剑绕开金色长弧 镜头同侧拉开，师傅先前送出的黄剑在空地前方走成一道开阔的横弧，徒弟沿低处平岩的边沿斜掠过去，身体倾侧到头发扬出肩线。让观众看清他从红光亮面进入断翼投下的暗处。近手红剑随他身形低低走过黑背景，远手红剑在后上方的烟里留一道更短的红痕。两支剑和他躲让时扬起的一阵白衣构成三个分开的层次。他借地面的高低差越过那半块落定的小岩石，整个人轻快地弹起、转回，鞋底着地时发出实在的一声响。跑动路线已经弯回师傅面前，这次是他更靠近低处平岩的中间，给她留出的路只剩岩壁一侧。远处喷口升起一束橘亮的熔岩，先亮后响，照出两人飞扬的发丝。摄影师把这次整个人的变向拍全，一直跟到两把红剑随他回身重新进入同一侧的视野。  20｜23.75—25.00秒｜师傅最后一次主动回攻，兜帽和灰袍晚半拍落下 摄影机从机鼻方向斜看向黑岩壁，师傅与石壁之间现在只隔几步。她迎着徒弟上前，右手黄剑在近前景快得只剩短短的扇形金痕，左手随剑柄回到身前，再一次明确合到右手之后。整个人带着黄光转过来，一片灰褐袍角带起地上的浮灰，后背的兜帽也横着飘起来。徒弟的一只脚实实在在被逼退，靠近镜头的红剑弹开，另一支稍晚才从他身体外侧转回。接下来她想再往前的一刻，左靴踩到巨石落下时飞散的一片黑壳。壳片往外滑，她下一个落脚只得往左后方找。徒弟的白靴已从平地中央跟上。摄影机停下来时有一记轻晃，焦点越过她肩膀，清晰了一下后面那道三角缺口。观众比她早半拍看见岩壁就在背后。  21｜25.00—26.25秒｜后退被截住，黑靴先停，肩背再碰到岩壁 先拍腰部高度的斜侧中景。徒弟转回来的两把红剑先后压进画框，她的黄剑先接到一声清脆撞击，又接到一次更沉的反弹。第二下落定，她的后脚已经踩在岩壁根部。靴跟退不动，上半身还在惯性里往后，左后肩先撞上缺口下方的粗黑岩面，灰褐的兜帽被挤扁，衣领牵动她的下巴。几片石屑从她耳边往下掉，掉过手背，再落到岩壁脚下。摄影师跟着两人后撤，到岩壁前也无处可退，只能侧开半步在两张脸之间找到视线。她下意识往脚边看了一眼，又迅速找回徒弟的眼睛，呼吸第一次接不上来。徒弟在画面右侧停住前冲的脚步，肩背却还在往前，两手的红剑从她的视野两边同时升高。镜头切前，清楚保留他两只手各自握着独立的金属柄。  22｜26.25—27.25秒｜岩壁旁的双人侧近景，双剑下劈，师傅伸手苦撑 保持双人同框。徒弟居右，左右手各持一把红色光剑，两道红刃随着两只手臂同时下劈。师傅居左，肩胛抵死在岩壁上。她右手的黄剑在身前迎住徒弟右手那支红刃，交点偏下、略靠摄影机这边，迸出第一蓬细小金白火星。她已无力同时招架第二把，左手慌忙离开自己的剑柄，抬起摊开，五指在离另一把红刃短短一掌远的地方苦苦托住。左掌与红刃之间的一小块空气受念力挤压，浮起的黑灰从两侧往外颤开。两道红剑都在持续下沉，黄剑和她的左掌跟着一点点退向自己。镜头看得清她手指的颤动和掌前的间隙，皮肤完整，脸就在这两处压力之后。摄影机随着那一次实在的冲撞往下一沉便稳住。正反打接住同一次下劈。  23｜27.25—28.50秒｜正打徒弟，双手两柄同压，近距离看见他咬牙切齿 从师傅肩头稍低处向上看徒弟。她的灰发和摊开的左手虚在画面左下角，徒弟脸与两只前臂占满中景偏近的画框。两支剑柄分别露在画面下缘，两只手仍在往下压。他前臂的白袖已皱成两束，指节因攥紧显得发白，牙齿咬得露出来，上唇发抖，咬肌跳了一下，视线死死压向下方的师傅。把焦点从一颗离镜头很近的火星后面找回到他的近眼，保留牙齿、颊边肌肉和眼神在同一个可读焦深里。左脸受自己的红刃近照，靠下的眼窝和鼻翼吃到黄剑反射。接触处又崩出一小串火星，其中一颗很亮的火星从他下巴边掠过，先把汗珠点成白金色，再消失在画框左侧。持续的剑鸣和他鼻腔里压紧的一口气跨过切点，直接反打师傅。  24｜28.50—30.00秒｜反打师傅，最后停在她无力招架时的恐惧上 从徒弟右肩旁略向下拍回去。镜头高度、视线方向与上一镜相合，她背后的岩壁清晰到能看见磨破的兜帽边卡在石缝里。徒弟的白袖和两截红刃在画面近处形成两条略虚的斜线，留出她的双眼、嘴和左手。她右手的黄剑仍被压得往下沉，左掌还朝外顶着，指尖剧烈发颤，小指先有一点蜷缩，掌心与另一道红刃之间的间隙正在慢慢缩短。开头焦点短暂落在掌心的灰上，她望向那只快要撑不住的手，立刻抬眼看徒弟。焦点抢回她的近眼并一直留到结束。刚才掠出上一镜的金色火星继续从她颧骨旁落下，瞳孔与湿润的下眼睑上各跳出一个亮点。红光分两侧压上脸，黄色剑光从下方托亮鼻梁和微张的嘴。她明明想吸气，喉头却只动了一下。最后几帧她睁着眼，望着仍在向下压的徒弟。停在她恐惧的脸上，第30秒硬切黑。  【同期声】  开场听到低沉地鸣、飞船外壳受热的细响和靴底碾碎浮石的一声脆响。师傅的英语口型与发音同步，尾音被风稍稍带远。之后只留喘息、衣料、脚步、风、石头和光剑。黄剑是稳定的中低频嗡鸣，右手红剑声偏尖，左剑点亮时多一条稍低的音。双红剑先后转过镜前，掠风声也错开半拍。  巨石刮地、离地时突然安静、岩壳裂开、两半先后落地，四个声音按动作出现。喷口的闷响稍晚于远处橙光，剑的接触与近处火花同步。最后同一声受压的电流从徒弟特写跨到师傅反打，火星仍在下落。第30秒画面与声音一起断开。全片硬切，无字幕、旁白、配乐或片尾字卡。',
        highlights: ['24-shot script', '21:9 anamorphic', 'EN dialogue + saber SFX'],
        durationSec: 30.04,
        width: 1440,
        height: 614,
        aspectRatioLabel: '21:9',
        resolutionLabel: '1080p',
        fps: 24,
        hasAudio: true,
        audioNote: 'English dialogue ("My child, I have to do this.") + diegetic saber & rock SFX',
        shotCountLabel: '24 shots',
        videoPath: `${KLING_45_PREFIX}/volcano-duel/video.mp4`,
        posterWebpPath: `${KLING_45_PREFIX}/volcano-duel/poster.webp`,
        posterAvifPath: `${KLING_45_PREFIX}/volcano-duel/poster.avif`,
        inputs: [
          {
            webpPath: `${KLING_45_PREFIX}/volcano-duel/input-1.webp`,
            role: 'First frame',
            alt: 'First-frame reference showing the white-robed apprentice facing a downed spacecraft on black volcanic rock',
          },
        ],
        creator: { name: 'Kling AI Internal', external: false },
      },
      {
        slug: 'fantasy-courier-race',
        title: 'Nocturnal Fantasy Courier Race',
        categoryId: 'action-vfx',
        summary:
          'High-speed 3-shot 3D animated chase banking over glowing giant mushrooms and a nocturnal stream, tracking a spinning burnt-orange seed pod and ribbon-like light wakes.',
        operation: 'text-to-video',
        promptLanguage: 'en',
        prompt: [
          'TAKE',
          '13.27 seconds, 16:9. Three shots of a nocturnal fantasy courier race, hard cuts at 3.57 and 5.97 seconds. Detailed cinematic 3D animation. The camera flies on banked curves with fast passes and short moments of absolute clarity.',
          'CRITICAL',
          'The viewer follows a single red light trail from a rotating seed pod to a flying courier and back again. The trail is a luminous wake in the air. Its fading loops reveal the route that the courier has just flown.',
          'GEOGRAPHY / FIRST FRAME',
          'A shallow stream runs from a basalt overhang at frame right into the lower left. Giant translucent pink mushroom crowns rise on the opposite bank. Violet shelves step up the rock. Cyan skylight from the upper left rims the cliff and glints in the water. Protect the veins in the pink caps.',
          'A burnt-orange seed pod with overlapping bark scales spins out of a recess. One courier wears a midnight-blue flight suit and a copper visor, trailing a red ribbon of light. The other wears pale teal with a pair of translucent lime-green gliding fins. Both aim for the moving pod.',
          'SHOT 01 | 0–3.57s | A dot overtakes the lens',
          'At 4 m above the stream and 16 m from the recess, use a fixed 90° diagonal field. Fly a descending hook around the outer lip of the overhang, banking into the turn.',
          '0–0.67s. A speck of amber swells until bark scales fill the frame. The pod rolls past within 25 cm, trailing orange sparks.',
          '0.67–2.67s. Both couriers skim opposite edges of the frame. Let the camera coast for a beat, looking up at the empty ledge until the pod reappears against blue sky.',
          '2.67–3.57s. Tighten the curve. Magenta crowns streak sideways and resolve into a red line running from the right edge to a tiny dark figure in the valley. Cut wide.',
          'SHOT 02 | 3.57–5.97s | Follow the loop',
          'Start 2 m above the bank, 7 m from the blue courier, 76° diagonal. Sweep around the outer side of the flight path, keeping the pink canopy behind the visor.',
          '3.57–4.34s. The blue courier folds into a tight corkscrew. Seen end-on, the fresh red wake forms a bright circular disc with a white-hot center.',
          '4.34–5.34s. The disc resolves side-on into three offset loops as the courier flies clear. The blue coat tail lags and passes across the lens.',
          '5.34–5.97s. The teal courier hangs for a fraction above a pink cap, eyes on the pod below. Green fins tilt together and drop out of frame. Cut on the empty cap.',
          'SHOT 03 | 5.97–13.27s | Skim the stream',
          'Start at 70 cm above the water, 14 m from the pod, 94° diagonal. Fly one low S-curve along the stream. Let the bend redirect the camera, keeping the horizon briefly tilted and the waterline visible.',
          '5.97–7.57s. The pod crosses low left. The blue courier dives from high right, passes so close that dark cloth fills the lens at 7.00s, then shrinks against the far crowns.',
          '7.57–9.87s. The courier banks across the lens again and exits left. The camera catches the rolling pod through a cloud of spores. Loose sparks peel away tangentially.',
          '9.87–11.60s. A red arc sweeps across the upper foreground. The teal courier glides down from upper right, green reflections racing over the water before the fins lift away at upper left.',
          '11.60–13.27s. The pod recedes. At 12.50s a dark sleeve and an amber flare brush the left edge. Coast into a canted, empty view of the stream for the last half second.',
          'AUDIO',
          'SFX only. Water below, air pressure rising before each pass, a brief crackle at the red flare and a soft scattering of grit. No dialogue, subtitles or music.',
          'LOCKS',
          "Two distinct couriers, one orange pod. Red traces the blue courier's past path. Green belongs to the other courier. End on the empty glade.",
        ].join('\n'),
        highlights: ['3D banked flight camera', 'Light-trail continuity', 'SFX-only audio'],
        durationSec: 11.79,
        width: 1440,
        height: 818,
        aspectRatioLabel: '16:9',
        resolutionLabel: '1080p',
        fps: 24,
        hasAudio: true,
        audioNote:
          'SFX only — stream water, air pressure swells, spark crackles (no music/dialogue)',
        shotCountLabel: '3 shots',
        videoPath: `${KLING_45_PREFIX}/fantasy-courier-race/video.mp4`,
        posterWebpPath: `${KLING_45_PREFIX}/fantasy-courier-race/poster.webp`,
        posterAvifPath: `${KLING_45_PREFIX}/fantasy-courier-race/poster.avif`,
        creator: { name: 'Kling AI Internal', external: false },
      },
      {
        slug: 'draft-upgrade-showcase',
        title: '480p Draft → 1080p Resolution Upgrade',
        categoryId: 'action-vfx',
        summary:
          'Side-by-side workflow demonstration comparing a fast 480p draft generation against its 1080p upgraded render — preserving combat choreography, camera timing, and particle detail.',
        operation: 'text-to-video',
        prompt: null,
        highlights: ['480p ↔ 1080p toggle', 'Draft-to-final workflow', 'Creator showcase'],
        durationSec: 15.04,
        width: 1440,
        height: 804,
        aspectRatioLabel: '16:9',
        resolutionLabel: '1080p (upgraded from 480p)',
        fps: 24,
        hasAudio: true,
        audioNote: 'Full combat & impact sound design preserved across both 480p and 1080p renders',
        shotCountLabel: 'Multi-shot battle',
        videoPath: `${KLING_45_PREFIX}/draft-upgrade-showcase/video.mp4`,
        posterWebpPath: `${KLING_45_PREFIX}/draft-upgrade-showcase/poster.webp`,
        posterAvifPath: `${KLING_45_PREFIX}/draft-upgrade-showcase/poster.avif`,
        draftVariant: {
          label: '480p Draft',
          resolutionLabel: '480p',
          videoPath: `${KLING_45_PREFIX}/draft-upgrade-showcase/video-480p.mp4`,
          posterWebpPath: `${KLING_45_PREFIX}/draft-upgrade-showcase/poster-480p.webp`,
          width: 832,
          height: 464,
        },
        creator: {
          name: '@ironstrawinc',
          external: true,
          handles: [
            {
              platform: 'Instagram',
              label: '@ironstrawinc',
              url: 'https://www.instagram.com/ironstrawinc/',
            },
            {
              platform: 'YouTube',
              label: '@IronStrawInc',
              url: 'https://www.youtube.com/@IronStrawInc',
            },
          ],
        },
      },
      {
        slug: 'world-deletion',
        title: '“The World Is Being Deleted” (45s)',
        categoryId: 'narrative-camera',
        summary:
          '45-second, 7-shot anamorphic sci-fi short where buildings, cars, ocean, and sky silently erase into white void before pulling back to reveal a teenager deleting her childhood world on a computer.',
        operation: 'image-to-video',
        promptLanguage: 'zh',
        prompt:
          '镜头1（0s-6s）场景内容男人坐在街边早餐摊 / 海边街道小店外，独自吃早餐。周围一切正常。清晨的海边城市街道，一个三十岁左右的普通男人独自坐在街边早餐摊前吃早餐，桌上有豆浆、包子、鸡蛋和简单餐具，街道上有稀疏行人和缓慢经过的车辆，远处能看到沿海建筑和朦胧海面，空气微冷，光线是阴天清晨的自然光，整体画面写实、克制、安静，电影级现实主义摄影，冷灰蓝色调，轻微手持镜头，从中近景缓慢推近，人物神情平静自然，环境真实生活化，没有夸张表演，4K，细节丰富，微颗粒质感，氛围安静但隐约不安。镜头调度关键词：medium shotslow push incinematic realismsubtle unease镜头2（6s-10s）场景内容远处一栋建筑突然无声消失。目标第一次异常必须“轻”，但要让人头皮发麻。延续上一镜头，男人正在吃早餐，镜头略微转向远处街区，一栋远处建筑在毫无预警、没有爆炸、没有倒塌声的情况下，突然被静默删除，整栋建筑瞬间消失，原位置只剩下一块巨大的纯白色虚无区域，边缘伴随极轻微的数字撕裂与像素闪烁，周围人群短暂停顿但没有大幅夸张动作，男人抬头愣住，画面保持现实主义、冷色调、安静压抑，删除效果极其干净，像世界被系统擦除，电影感，镜头从男人视线方向微微推过去，强调远处空白的诡异感。关键约束：无爆炸无碎石无烟尘强调“静默消失”镜头3（10s-16s）场景内容连锁删除开始：车、人、路边设施依次消失。目标让观众意识到不是幻觉，而是世界正在系统性崩塌。视频提示词中文提示词：镜头切换到更开阔的街道视角，世界开始连续被删除：一辆正在行驶的汽车突然消失，一位路人走着走着无声消失，路边的广告牌、信号灯、长椅、街边摊位依次消失，每一次消失都极其安静，没有爆炸，没有坍塌，只留下大片纯白虚无，白色空洞逐步侵蚀现实空间，边缘带有轻微的数字故障感和几何噪点，男人站起身惊慌地后退，呼吸急促，周围秩序开始崩坏，但整体依然保持现实主义摄影和克制表演，镜头横移并跟随男人，节奏开始加快，压迫感增强。镜头4（16s-23s）场景内容天空和海洋也开始被删除。目标尺度升级，现实边界彻底崩坏。视频提示词中文提示词：镜头跟随男人转身望向海边和天空，先是远处海平面的一部分无声消失，蓝灰色海洋被纯白空白吞没，接着天空像被擦除一样，从远处开始一块块静默消失，云层、海鸟、天际线接连被删除，整片世界露出超现实的纯白虚无背景，仿佛现实贴图正在被卸载，男人彻底慌乱，丢下手里的食物开始奔跑，镜头快速跟拍，环境逐步失去声音和存在感，空旷而恐怖，电影级写实摄影，冷灰色调，极简而震撼。镜头5（23s-31s）场景内容男人疯狂奔跑，试图逃离删除边界。目标形成强烈追逐感，但“追他的不是怪物，是空白”。视频提示词中文提示词：男人沿着街道疯狂奔跑，镜头以稳定跟拍和轻微手持结合的方式紧跟其后，身后的现实世界不断被纯白虚无吞噬，建筑、汽车、路灯、路面标线依次无声消失，白色删除边界像一面看不见尽头的空白墙迅速逼近，边缘伴随细微数字撕裂和像素闪烁，男人惊恐回头，拼命奔跑，四周空间越来越少，真实城市正在像一个虚拟场景一样被系统卸载，电影感强烈，节奏明显加快，压迫感、窒息感极强。镜头6（31s-38s）场景内容全世界只剩下他。目标制造最孤绝的一幕。视频提示词中文提示词：男人最终停下，四周的城市、海洋、天空、道路、所有人类痕迹都已经被删除，整个世界只剩下他一个人站在无边无际的纯白虚无中，地面也逐渐变得不完整，仿佛最后的场景残片正在被抹除，镜头缓慢围绕他旋转，人物渺小、孤立、惊恐、喘息，纯白背景吞没一切参照物，形成极简而巨大的存在主义压迫感，电影级现实主义人物表演，光线柔白，安静得近乎真空，数字恐怖氛围拉满。镜头7（38s-45s）场景内容镜头拉远，揭示真相：一个女孩正在电脑上删除自己童年创造的虚拟世界。目标完成反转，瞬间升维。视频提示词中文提示词：镜头从纯白虚无中的男人开始极速后拉，逐渐揭示他所在的白色空间其实是电脑屏幕中的一个小型虚拟世界，继续拉远，一位十几岁左右的女孩坐在昏暗安静的房间里，面前是一台电脑，她神情平静，正在操作删除界面，屏幕中的世界被她一点点清除，桌上散落着童年绘画、旧笔记本、玩具和数据线，房间光线柔暗，带一点怀旧感与淡淡伤感，女孩像是在删除自己童年亲手创造的世界，镜头最终停留在女孩与屏幕的关系上，形成认知反转，整体依旧保持现实主义电影风格、冷色调、克制表演，结尾极具余韵。总提示词：一支45秒的电影级短片，主题是“世界正在被删除”，数字恐怖与现实主义结合。故事开始于清晨海边城市的一家街边早餐摊，一个普通男人独自吃早餐，周围一切真实自然、安静克制。随后远处一栋建筑在毫无预警、没有爆炸没有坍塌的情况下被静默删除，原位置留下纯白色虚无区域。接着汽车、行人、街道设施、海洋、天空开始依次被删除，整个现实世界像虚拟场景一样被系统擦除，删除效果极其干净，伴随轻微数字撕裂、像素故障和几何噪点，但绝不夸张。男人惊慌逃跑，试图逃离不断逼近的白色删除边界，最终整个世界只剩下他一个人站在无边纯白虚无中。结尾镜头极速拉远，揭示这一切其实是一个女孩在电脑中删除自己童年时创造的虚拟世界。整体风格为电影级现实主义摄影，4K质感，24fps电影感，冷灰蓝色调，微颗粒，真实自然光，克制表演，安静压抑，极简而震撼，具有强烈的数字恐怖和存在主义氛围。',
        highlights: ['45s single generation', '7-shot twist arc', '21:9 anamorphic'],
        durationSec: 45.04,
        width: 1440,
        height: 614,
        aspectRatioLabel: '21:9',
        resolutionLabel: '1080p',
        fps: 24,
        hasAudio: true,
        audioNote:
          'Atmospheric street ambience fading into eerie silence with subtle digital deletion cues',
        shotCountLabel: '7 shots',
        videoPath: `${KLING_45_PREFIX}/world-deletion/video.mp4`,
        posterWebpPath: `${KLING_45_PREFIX}/world-deletion/poster.webp`,
        posterAvifPath: `${KLING_45_PREFIX}/world-deletion/poster.avif`,
        inputs: [
          {
            webpPath: `${KLING_45_PREFIX}/world-deletion/input-1.webp`,
            role: 'First frame',
            alt: 'First-frame reference of a man eating breakfast alone at a coastal street stall on an overcast morning',
          },
        ],
        creator: { name: '清 / Aria', external: true },
      },
      {
        slug: 'terminal-evacuation',
        title: 'First-Person Terminal Evacuation',
        categoryId: 'narrative-camera',
        summary:
          '25-second unbroken handheld POV single take navigating around an information desk as pale gas creeps beneath glass doors and passengers sprint into a dark stairwell.',
        operation: 'image-to-video',
        promptLanguage: 'en',
        prompt: [
          "TAKE — 25.08 s, one 16:9 wide first-person take from a late passenger's viewpoint during a terminal evacuation. Irregular low handheld pitch and roll, no floating stabilization.",
          '',
          'MAP — Benches line the left wall. Glass doors are beyond them, the muted green information island stands in the middle, and the opposite ticket counters end at a dark doorway beside the staircase on the right. A red cylinder punctuates the back wall under a grid of ceiling panels. The short-haired lead wears a charcoal rain shell. The Asian traveler wears a mint tie-neck blouse and plum skirt, her companion an orange jacket, navy cap and tan backpack.',
          '',
          '00.00–02.50 · Start close to the floor, canted right, then tilt down toward a teal-uniformed attendant lying back beside the bench. A hand touches the loose key ring at the edge of his jacket. Rise shakily as a sleeve briefly occludes the lens at two seconds.',
          '02.50–05.20 · Level off gradually, the ceiling remaining slightly oblique. Blue then red reflections pass through the glass and across the floor. The charcoal-coated lead walks away in the right third and glances toward the waiting pair.',
          '05.20–08.50 · Move around the right side of the island with three uneven forward steps. The island grows rapidly and slides left. The lead turns toward a seated bystander near the paneled wall, extending a hand to them. The woman in mint stiffens at the back counter.',
          '08.50–11.30 · A hard vertical stumble stretches the ceiling lights into pale streaks for a third of a second. Recover low, see the seated bystander curl sideways and the lead recoil a pace. At 11.04 a quick body turn snaps the view back toward the entrance.',
          '11.30–14.50 · Hold on the doors with residual roll. A small pale cloud creeps under the glass and balloons low across the terrazzo. Cool and warm reflections color it in turns. Pan right as it reaches the near end of the counter.',
          '14.50–17.95 · The mint-bloused woman comes straight toward the lens, her orange-jacketed companion just behind. Her steps accelerate, her mouth opens on an intake of breath and her eyes lift from the floor to the viewer. The lens stays wide as her face grows from a distant figure to a near close-up.',
          '17.95–20.55 · Drift inches backward. Her lips tremble, eyes squeeze shut for an instant, then reopen toward a sound on the right. She pivots abruptly away, her straight black bob swinging across her cheek while the orange shoulder enters along the left edge.',
          '20.55–23.50 · Follow as the companion sets the bag down for a moment and bends beside the stairs, lifts the tan duffel by its cream loops, straightens with one shoulder lower and steps into the dark passage. Keep the backpack swinging half a beat behind the hips.',
          '23.50–25.08 · Let the light fall off rapidly in the doorway. One final forward bob, then the silhouette disappears and the image goes black.',
          '',
          "AUDIO — Shoe scuffs, a small ring of keys, distant commotion behind glass, a low traveling hiss and the woman's quick breath. LOCKS — The heaviest blur belongs to the stumbles. Facial reactions are readable during the close pause.",
        ].join('\n'),
        highlights: ['25s unbroken POV', 'Spatial geography lock', 'Diegetic SFX'],
        durationSec: 25.04,
        width: 1440,
        height: 818,
        aspectRatioLabel: '16:9',
        resolutionLabel: '1080p',
        fps: 24,
        hasAudio: true,
        audioNote: 'Diegetic shoe scuffs, key jingle, gas hiss, and hurried breathing',
        shotCountLabel: '1 continuous take',
        videoPath: `${KLING_45_PREFIX}/terminal-evacuation/video.mp4`,
        posterWebpPath: `${KLING_45_PREFIX}/terminal-evacuation/poster.webp`,
        posterAvifPath: `${KLING_45_PREFIX}/terminal-evacuation/poster.avif`,
        inputs: [
          {
            webpPath: `${KLING_45_PREFIX}/terminal-evacuation/input-1.webp`,
            role: 'First frame',
            alt: 'First-frame reference inside a blue-lit terminal lobby with terrazzo floor and muted green counter',
          },
        ],
        creator: { name: 'Kling AI Internal', external: false },
      },
      {
        slug: 'office-mockumentary',
        title: 'Office Whip-Pan Mockumentary',
        categoryId: 'character-acting',
        summary:
          '21-second single documentary take executing three motivated whip pans across office blinds — landing on a suppressed, delighted smile with natural spoken English dialogue.',
        operation: 'image-to-video',
        promptLanguage: 'en',
        prompt: [
          'TAKE | 21 s, 16:9. A single documentary take with three motivated pans across office blinds. Slight shoulder breathing when settled. The invitation surprises her; by the time she can answer the interviewer her composure is gone.',
          'FIRST FRAME | Use the supplied frame: doorway at right, fair-skinned man leaning in with one hand on the jamb, dark suit, lilac shirt and tie. Horizontal blinds and a blue computer screen occupy the left. Across those same blinds sits a woman with short copper curls, pink shirt and raspberry cardigan, against a beige panel beside the glazed partition.',
          'SHOT 01 | 0–21 s. 0–4 s: From seated eye height, hold the man in a medium doorway view. He starts to speak, falters, then asks. A small low gesture with his free hand, fingers curled, finishes before his shoulders relax. The woman remains offscreen.',
          '4–6.7 s: Pan left to her at head-and-shoulders size. For several frames the slats sweep emphatically rightward across frame; the operator arrests the movement just after finding her. She has already turned her head right toward him. Brows lift a little, mouth briefly opens to answer; hold her sideways eyeline.',
          '6.7–9.6 s: Pan right across the same blinds. The camera lands on the man still in the opening, smiling now, keeping one hand on the jamb. He confirms, gives a small nod. Start the last pan while he is still visible.',
          '9.6–11 s: Whip left. Give the blinds and their upright black divider most of a second to cross in broad streaks, then find her turning from the door to the interviewer. Ease the framing a little closer, focus catches her eyes just after the operator catches her head.',
          "11–16 s: She holds the interviewer's gaze, lips slightly parted. Around 12 s they close and one corner starts to rise. She glances down, presses the smile back for an instant, then both cheeks lift and her teeth show by 14.5 s. Her eyelids close for one short delighted beat.",
          '16–21 s: A small inhale; she opens her eyes, shakes her head a fraction and tries to resume the interview through the lingering grin. Keep her face and the edge of the blinds in the same frame. Comfortable silence before she speaks.',
          'AUDIO | His tentative invitation to dinner, her quick assent, his pleased confirmation. After the pause she asks the interviewer to repeat the question. Separate voices and align the mouth openings. Fluorescent-room hum beneath, no music or captions.',
        ].join('\n'),
        highlights: ['3 whip pans in 1 take', 'Two-voice EN lip-sync', 'Micro-expression arc'],
        durationSec: 21.04,
        width: 1440,
        height: 818,
        aspectRatioLabel: '16:9',
        resolutionLabel: '1080p',
        fps: 24,
        hasAudio: true,
        audioNote: 'Two-speaker English dialogue with room hum (no music or captions)',
        shotCountLabel: '1 continuous take',
        videoPath: `${KLING_45_PREFIX}/office-mockumentary/video.mp4`,
        posterWebpPath: `${KLING_45_PREFIX}/office-mockumentary/poster.webp`,
        posterAvifPath: `${KLING_45_PREFIX}/office-mockumentary/poster.avif`,
        creator: { name: 'Kling AI Internal', external: false },
      },
      {
        slug: 'fish-sorter-drama',
        title: 'Restrained Emotional Close-Up (4:3)',
        categoryId: 'character-acting',
        summary:
          'Intimate 4:3 observational drama testing sustained eye-line continuity, natural skin texture, one quiet Mandarin line, and a restrained emotional break.',
        operation: 'image-to-video',
        promptLanguage: 'en',
        prompt: [
          'TAKE',
          'Three shots, 28.23 seconds, 4:3, real time. Fade through black into Shot 2. Hard cut to Shot 3. One adult East Asian fish sorter tries to reassure someone across the aisle. She gets through one sentence. She waits for a response, looks away and loses control of her breathing. Intimate observational drama, soft grain, natural skin texture, breathing-scale handheld drift.',
          'CRITICAL',
          'Her mouth keeps trying to reassure the listener while her eyes give her away. Each time she presses her lips together it works for less time. Save the first audible sob for the last two seconds. Keep the brow, lower lip and entire chin in frame through the break.',
          'ASSETS / GEOGRAPHY / FIRST FRAME',
          'Keep one woman throughout: broad oval face, straight dark brows, short nearly center-parted straight black hair brushing the jaw and tucked behind one ear. One faded mustard cotton work shirt with a broad open collar.',
          'She stands a meter in front of a seamed blue-green wall with a low chipped red rail. Ribbed frosted glass in dark metal frames rises above a stainless sorting counter at screen-left. The unseen listener stands across the aisle, just left of the first camera position. Stay on one side of their eyeline so every return glance lands screen-left. Soft window light grazes her near cheek, catching the wet lower lashes and the fine folds under her mouth. Expose for skin.',
          'She is already looking down-left at the counter edge. Her lips rest slightly apart. A thin wet trail glints high on her window-side cheek. Her hands stay below frame.',
          'SHOT 01 | 0.00–7.53s | She tries to put the listener at ease',
          'Just below eye level on the window side, 40° diagonal field of view, 0.55 m away. Her face fills nearly half the frame width, right of center. Hold both eyes, chin and mustard collar against the bright panes at left. The operator stays planted. The frame rises with one breath and settles.',
          '0.00–2.20s | Her eyes lift to the listener before her head follows. Her lower lids rise against the wet rims of her eyes. The inner ends of her brows draw a little closer.',
          '2.20–4.60s | She presses her lips together. The near corner edges up a few millimeters while the other stays level. The center of her lower lip pushes up against the upper lip and interrupts the curve.',
          '4.60–7.10s | A small breath parts the lips, showing a sliver of teeth. She catches it, seals her lips again and gives one slow, uneven blink. Her eyes find the listener again with the crease between her brows still there.',
          '7.10–7.53s | Fade down. Hold black from 7.40 to 7.53s.',
          'SHOT 02 | 7.53–20.43s | She says it once',
          'Fade up at eye height on the same side, 34° diagonal, 0.50 m away. The short-haired woman faces screen-left, both eyes visible, mustard collar low at right, blue-green wall soft at left. Hold focus on the near eye. Keep her chin level.',
          '7.53–10.50s | The raised corner slowly sinks. She takes air through her nose and the nostrils widen slightly. The inner brows lift toward each other, leaving a short vertical crease above the nose.',
          '10.50–12.00s | She blinks once and fixes on the listener. Her jaw releases just enough to start D1.',
          '12.00–14.10s | D1 begins with steady eye contact. As the first clause ends, her lower lids bunch upward and her voice runs short of air.',
          '14.10–15.10s | At the comma her eyes close. Her lips meet and her throat moves once as she swallows. The brow stays drawn.',
          '15.10–17.90s | She opens her eyes to find the listener again and finishes D1. One corner tries to lift on the last two syllables, then gives way before the sound ends.',
          '17.90–20.43s | She holds eye contact a beat longer, waiting. Her gaze falls to the counter edge, then her chin follows. She presses her lips flat until a small patch of skin dimples beneath the lower lip.',
          'SHOT 03 | 20.43–28.23s | She almost holds it in',
          'Hard cut at eye height, farther round the same side, 32° diagonal, 0.49 m away. The woman in mustard fills frame-right in left-facing profile against blue-green blur. Match the lowered gaze, compressed lips, dimpled chin and wet cheek across the cut. Hold the frame as she turns just far enough for the far brow and both mouth corners to come into view.',
          '20.43–23.20s | Her near eye flicks toward the listener once, then closes as she turns. Her lips part for a shallow breath. She draws her lower lip in and holds it gently under the upper one.',
          '23.20–25.50s | She releases her lip and lets the breath out slowly through her nose. The tight skin on her chin smooths a little and her lips settle into a level line. For half a second she seems to have managed it.',
          '25.50–26.40s | The next inhale catches halfway. Her inner brows pinch upward, her closed lids squeeze tighter and the skin under her lower lip bunches up again.',
          '26.40–27.35s | The near corner pulls sideways toward her ear, deepening the cheek fold. The center of the lower lip drops first. Her jaw drops on the first pulse of a sob, exposing a thin line of teeth.',
          '27.35–28.20s | She lifts her jaw halfway to close her mouth, but the lips tremble just short of touching. A second, smaller pulse of air opens them again as a bead slips from the lower lashes onto the existing wet track. Cut while she is still trying to close her mouth.',
          '28.20–28.23s | One black frame.',
          'AUDIO',
          'D1 | 12.00–17.90s | Fish sorter, live on camera, Mandarin, spoken once: “即使他是骗子，我也无法狠他。”',
          'Low conversational onset. Pause once at the comma for the swallow. The second clause starts on less air, with a small catch before the last two syllables. Keep the final syllable intelligible and let its pitch fall. The offscreen listener stays silent.',
          'Carry the distant ventilation hum and close breathing across both transitions. After D1, only breath, a faint collar rustle and the two uneven pulses of one sob. No music.',
          'LOCKS',
          'Exactly one woman on screen. D1 is the only speech. After D1 her mouth moves only with the effort to contain her breath. Clean picture without subtitles or text. Keep the shoulders quiet and the head in frame. The cheek stays wet through both transitions.',
        ].join('\n'),
        highlights: ['4:3 academy ratio', 'Mandarin dialogue + breath', 'Micro-expression acting'],
        durationSec: 18.38,
        width: 1440,
        height: 1090,
        aspectRatioLabel: '4:3',
        resolutionLabel: '1080p',
        fps: 24,
        hasAudio: true,
        audioNote:
          'Quiet Mandarin line ("即使他是骗子，我也无法狠他。") + close breathing & room hum',
        shotCountLabel: '3 shots',
        videoPath: `${KLING_45_PREFIX}/fish-sorter-drama/video.mp4`,
        posterWebpPath: `${KLING_45_PREFIX}/fish-sorter-drama/poster.webp`,
        posterAvifPath: `${KLING_45_PREFIX}/fish-sorter-drama/poster.avif`,
        inputs: [
          {
            webpPath: `${KLING_45_PREFIX}/fish-sorter-drama/input-1.webp`,
            role: 'First frame',
            alt: 'First-frame reference portrait of a woman in a faded mustard work shirt in front of frosted glass',
          },
        ],
        creator: { name: 'Kling AI Internal', external: false },
      },
      {
        slug: 'graphic-city-fan',
        title: 'Graphic City & Folding Fan',
        categoryId: 'stylized',
        summary:
          '27-second flat-color cobalt, ivory, scarlet, and cyan motion design animation combining razor-sharp held illustrations with 2-to-5-frame graphic wipes and rhythmic SFX.',
        operation: 'text-to-video',
        promptLanguage: 'en',
        prompt: [
          'TAKE — 26.73 s, 16:9. A graphic city wakes when a guide opens a folding survey fan. Very sharp held drawings alternate with two-to-five-frame wipes. Optical shake is negligible.',
          '',
          'GEOGRAPHY — A cobalt floor beneath an ivory transit diagram with blue rail lines, an isolated scarlet bench, then a long dark avenue opening toward a cyan disc. The guide has an ivory crop, black coat and cyan heels. The white-bearded guest with dark glasses and a tall pointed crest holds a red drink. The courier has indigo curls and an asymmetric white collar.',
          '',
          '00.00–02.13 · Begin at floor height with the guide’s two black platform boots and bright cyan heels cropped into the right half of a cobalt field, the pleated silver fan suspended between her legs. Slide the feet in offset increments against a fixed field. The fan trails the leading step, a cyan wedge extends under each landing and tiny registration dashes flick past.',
          '02.13–04.23 · Black wedges open from both edges around a waist-up right-facing profile. The guide advances with almost no bob while elbow-shaped blue rails scroll left. Her chin sinks a fraction before she stops.',
          '04.23–06.15 · Multiply the profile inside three nested rectangles with a slight delay. A blue circle closes behind her head. Snap a horizontal band of eyes across the entire screen, the outer lids lowering before the pupils turn forward.',
          '06.15–08.10 · Face front as an electric moth shape crosses her brow. Pull briskly to full length as she opens the fan from the hip across the frame. Circular dials accelerate past the lens in alternating white and black exposures with one diagonal brush smear at the peak.',
          '08.10–09.83 · Freeze on a distant centered figure between paper towers, a white disc above her, long reflection below. Keep the silhouette still while the buildings telescope outward.',
          '09.83–12.97 · Smash in to an angular tumbler, widen to the guest reclining cross-legged on the red bench, then cut back through the glass. He tips it once. The liquid climbs the right wall, folds back and levels as a slight smile appears above the rim.',
          '12.97–15.62 · Geometric slats divide and slide away. Track backward at heel height as the courier runs toward camera, soles briefly filling the lower frame. Ground lines lengthen on each beat while the upper city remains a hard silhouette.',
          "15.62–19.13 · A diagonal white sweep raises the view up the courier's back. Rush backward from shoulder distance to a very wide, slightly canted empty avenue, his figure suddenly small against an enormous dial. Slow sharply into a hold as its hand moves.",
          '19.13–20.68 · Cut close behind the left shoulder. A blue moth brushes his ear, his eyes move first, then his head follows in three small increments. Horizontal scan lines spread down his face.',
          '20.68–23.67 · Alternating silhouettes line the street. Fold the negative space between them into a tall ink creature, then a luminous cyan branching shape. A rapid central plunge down an empty rail corridor makes the walls streak only at the periphery.',
          "23.67–26.73 · A hard tilted skyline holds beneath a giant dark eclipse. Thin coral fissures grow across the disc as the courier's coat hem lifts. At 25.28 the shapes collapse into a compact pale abstract mark on black and hold.",
          '',
          "AUDIO — Dry foot strikes, paper flicks, a single glass clink, cloth and a receding urban rumble. LOCKS — Preserve the three distinct silhouettes, hard graphic edges on holds, and the guide's left-to-right travel.",
        ].join('\n'),
        highlights: ['Hard graphic edges', '11 timed beats', 'Minimalist SFX'],
        durationSec: 27.04,
        width: 1440,
        height: 818,
        aspectRatioLabel: '16:9',
        resolutionLabel: '1080p',
        fps: 24,
        hasAudio: true,
        audioNote: 'Dry foot strikes, folding-fan paper flicks, glass clink, and urban rumble',
        shotCountLabel: '11 beats',
        videoPath: `${KLING_45_PREFIX}/graphic-city-fan/video.mp4`,
        posterWebpPath: `${KLING_45_PREFIX}/graphic-city-fan/poster.webp`,
        posterAvifPath: `${KLING_45_PREFIX}/graphic-city-fan/poster.avif`,
        creator: { name: 'Kling AI Internal', external: false },
      },
      {
        slug: 'police-interrogation',
        title: 'One-Line Prompt: Interrogation Room',
        categoryId: 'simple-prompts',
        summary:
          'Generated from a single 21-character Chinese sentence — automatically staging over-the-shoulder interrogation lighting, nervous posture, and stammering Mandarin speech.',
        operation: 'text-to-video',
        promptLanguage: 'zh',
        prompt: '一个男人在警察局被审讯，他很紧张在结巴的说话',
        highlights: ['1-sentence prompt', 'Auto-staged lighting', 'Stammering ZH speech'],
        durationSec: 15.04,
        width: 1440,
        height: 818,
        aspectRatioLabel: '16:9',
        resolutionLabel: '1080p',
        fps: 24,
        hasAudio: true,
        audioNote: 'Spoken stammering Mandarin interrogation dialogue with room acoustics',
        shotCountLabel: 'Single scene',
        videoPath: `${KLING_45_PREFIX}/police-interrogation/video.mp4`,
        posterWebpPath: `${KLING_45_PREFIX}/police-interrogation/poster.webp`,
        posterAvifPath: `${KLING_45_PREFIX}/police-interrogation/poster.avif`,
        creator: { name: 'Kling AI Internal', external: false },
      },
      {
        slug: 'car-restoration',
        title: 'One-Line Prompt: Fast-Paced Car Rebuild',
        categoryId: 'simple-prompts',
        summary:
          'Single-sentence image-to-video prompt turning a static reference frame into a rhythmic, fast-cut automotive disassembly, modification, and restoration montage.',
        operation: 'image-to-video',
        promptLanguage: 'zh',
        prompt: '帮我做一个动感的快节奏汽车拆解改装翻新视频',
        highlights: ['1-sentence I2V prompt', 'Fast-cut mechanical rhythm', '480p preview stream'],
        durationSec: 15.04,
        width: 848,
        height: 480,
        aspectRatioLabel: '16:9',
        resolutionLabel: '480p preview stream',
        fps: 24,
        hasAudio: true,
        audioNote: 'Upbeat mechanical tool impacts, wrench ratchets, and rebuild montage SFX',
        shotCountLabel: 'Fast montage',
        videoPath: `${KLING_45_PREFIX}/car-restoration/video.mp4`,
        posterWebpPath: `${KLING_45_PREFIX}/car-restoration/poster.webp`,
        posterAvifPath: `${KLING_45_PREFIX}/car-restoration/poster.avif`,
        inputs: [
          {
            webpPath: `${KLING_45_PREFIX}/car-restoration/input-1.webp`,
            role: 'First frame',
            alt: 'Reference photo of a classic car inside a bright garage workshop',
          },
        ],
        creator: { name: 'Kling AI Internal', external: false },
      },
      {
        slug: 'jungle-archery',
        title: 'Barefoot Handstand Toe-Archery',
        categoryId: 'creator-highlights',
        summary:
          '18-second physical-constraint stress test: one continuous 14-second shot kicking into a boulder handstand and firing a bow with bare toes, cutting cleanly to the arrow splitting a distant orange fruit.',
        operation: 'image-to-video',
        promptLanguage: 'en',
        prompt:
          'CAST LOCK: Midday in the Cassara jungle, bright warm daylight falling through the canopy onto a flat, waist-high boulder at the edge of a wide clearing of short grass and ferns ringed by thick jungle. Far across the clearing, about thirty metres away, a single small round orange fruit hangs alone on a thin vine against the dark trunk of a huge tree. One character only: Tuya, alone beside and on the boulder, keeping exactly the look, clothes and colouring of the first frame. Tuya has no footwear on her feet at any moment. The huge far tree stands across the clearing on the right side of the frame for the whole clip. Tuya looks only at her bow, the stone or the far tree, never at the lens. Everything moves at natural real-time speed, no slow motion, no speed ramps. Sound: jungle ambience, birdsong, insects buzzing, a light breeze. Tuya never speaks in this clip.  SHOT 1 (14s, medium, low angle, side, handheld, one continuous take with no cuts)  CAM: One continuous low side shot of the flat boulder, held steady, starting exactly on the first frame. As Tuya goes up into her handstand the frame widens just enough to keep her whole body in view, and it stays that way for the rest of the shot. The far tree stays on the right of the frame.  ACT: Tuya stands at the left end of the boulder, leaning over it, and lays the bow and the single arrow flat on the stone. She lifts the quiver strap over her head and drops the quiver on the grass at the foot of the boulder. She plants both palms on the stone, kicks up into a steady handstand facing the far tree, and holds it perfectly balanced. Then Tuya slowly arches her back so her legs curve over above her head toward the far tree like a competition foot-archer. She grips the bow with the toes of her left foot, hooks the bowstring with the toes of her right foot and draws it back, the arrow resting along her foot, aiming over her own head at the far tree. She holds perfectly still for a breath. Then the toes of her right foot let go of the string and the arrow shoots away across the clearing in a fast, flat line toward the tiny orange fruit on the far tree, the bowstring snapping forward and the bow trembling in her left foot.  AUDIO: Soft footsteps in grass, the bow and arrow clicking onto stone, the quiver dropping on the grass, a soft grunt of effort, the boulder scraping under her palms, a held breath, a single bird call, the bowstring creaking tight, a long, controlled exhale, silence, then a sharp twang and the arrow hissing away through the air.  SHOT 2 (4s, close, eye level, front, handheld)  CAM: Close shot on the orange fruit hanging alone on its thin vine against the dark trunk of the far tree.  ACT: The orange fruit hangs still for a moment. The arrow slams straight through the centre of the fruit, bursting it apart in a spray of orange juice and pulp, and pins half of it to the tree trunk, the arrow quivering in the bark, juice running down the dark bark.  AUDIO: A wet burst, a solid thunk into wood, the arrow shaft humming, birdsong returning. Audio contains no music, no soundtrack, no background score, no instrumental — only diegetic sound effects and ambience.',
        highlights: ['Complex anatomy & physics', 'Real-time 14s + 4s cut', 'Diegetic SFX only'],
        durationSec: 18.04,
        width: 1440,
        height: 818,
        aspectRatioLabel: '16:9',
        resolutionLabel: '1080p',
        fps: 24,
        hasAudio: true,
        audioNote:
          'Diegetic jungle ambience, bowstring creak, sharp twang, and arrow impact (no music)',
        shotCountLabel: '2 shots',
        videoPath: `${KLING_45_PREFIX}/jungle-archery/video.mp4`,
        posterWebpPath: `${KLING_45_PREFIX}/jungle-archery/poster.webp`,
        posterAvifPath: `${KLING_45_PREFIX}/jungle-archery/poster.avif`,
        inputs: [
          {
            webpPath: `${KLING_45_PREFIX}/jungle-archery/input-1.webp`,
            role: 'First frame',
            alt: 'First-frame reference of barefoot archer Tuya standing beside a mossy jungle boulder with bow and quiver',
          },
        ],
        creator: {
          name: 'Stevie Mac',
          external: true,
          handles: [
            { platform: 'X', label: '@StevieMac03', url: 'https://x.com/StevieMac03' },
            {
              platform: 'Instagram',
              label: '@stevenmacgregor03',
              url: 'https://www.instagram.com/stevenmacgregor03/',
            },
            {
              platform: 'TikTok',
              label: '@steviemac03x',
              url: 'https://www.tiktok.com/@steviemac03x',
            },
          ],
        },
      },
      {
        slug: 'tavern-takeout',
        title: '“Then I’ll Take It To Go” (5-Ref Comedy)',
        categoryId: 'creator-highlights',
        summary:
          '20-second 1990s 35mm retro comedy combining 5 character & set references: plush medieval tavern monsters turn away a panda-masked patron, so he uproots and carries off the entire building.',
        operation: 'reference-to-video',
        promptLanguage: 'zh',
        prompt: [
          '【图片资产说明】',
          '图1：男主角，亚洲男性，戴巨大熊猫毛绒头套、黑色圆形墨镜，身穿黑绿拼色冲锋衣、黑色短裤及运动鞋。保持人物面部、服装、头套造型一致，性格冷静、面无表情。',
          '图2：女主角，黑色短发亚洲女孩，黑色外套、双肩包，具有冷淡、疏离的气质，是男主角的同行伙伴。',
          '图3：影片主要场景，中世纪欧洲乡野酒馆，茅草屋顶、木质结构、石板小路、自然植被，具有复古奇幻电影的真实置景质感。酒馆内部根据外部建筑风格自然延伸。',
          '图4：酒馆老板，绿色毛绒怪物，拥有细长睫毛、半睁的眼睛、肥厚的人类嘴唇，神情傲慢而不耐烦。',
          '图5：酒馆服务员，粉色毛绒怪物，拥有多根触角、绿色眼睛、夸张的红色嘴唇和两颗突出的牙齿，性格一本正经。',
          '【影片风格】',
          '16:9，35mm复古胶片电影摄影，真实实拍质感，明显但自然的胶片颗粒，低饱和色彩，深邃的暗部，轻微镜头柔化，自然阳光与室内暖色烛光。90年代奇幻电影与日式无厘头喜剧结合。怪物具有真实的实体毛绒皮套、机械木偶质感，而非卡通CG。摄影构图讲究，表演严肃克制，荒诞的情节与真实的电影质感形成强烈反差。',
          '【镜头1｜0-4s】',
          '广角远景，图1熊猫男与图2短发女孩沿着乡野石板路走向图3酒馆。微风吹动树叶与女孩的头发，阳光透过树枝洒落。熊猫男推开沉重的木门，镜头从背后跟随两人进入酒馆，光线由室外自然过渡至昏暗室内。',
          '【镜头2｜4-9s】',
          '酒馆内坐满了各种长相荒诞的毛绒生物。原本热闹的酒馆突然安静下来，所有怪物齐刷刷地转头看向熊猫男。',
          '图4绿色怪物老板从吧台后缓缓探出脑袋，上下打量熊猫男，镜头快速推近它肥厚的嘴唇。',
          '绿色怪物：“不好意思，我们这里不接待长得奇怪的客人。”',
          '熊猫男沉默。',
          '【镜头3｜9-14s】',
          '熊猫男转头看向短发女孩，女孩一脸无辜地耸肩。',
          '图5粉色怪物服务员走过来，拿出一面镜子举到熊猫男面前，神情严肃。',
          '粉色怪物：“你自己看看，像话吗？”',
          '快速切换绿色怪物、粉色怪物、熊猫男三个极具反差的面部特写，现场陷入尴尬的沉默。',
          '【镜头4｜14-20s】',
          '熊猫男面无表情地走出酒馆，弯腰抓住建筑底部，突然将整栋巨大的酒馆连根拔起，轻松举过头顶。',
          '极低角度广角镜头，泥土、木桶和杂物纷纷坠落，酒馆里的怪物惊慌尖叫。短发女孩站在旁边，淡定地整理被风吹乱的头发。',
          '熊猫男：“那我打包。”',
          '切至超远景，熊猫男举着整栋酒馆沿着乡间小路离开，女孩双手插兜跟在旁边。',
          '画面突然切黑。',
          '【声音设计】',
          '自然鸟鸣、风声、木门吱呀声、酒馆嘈杂声。对白出现时音乐停止，保留尴尬的空气感。最后举起酒馆时突然响起宏大的中世纪史诗交响乐，配合建筑震动与怪物尖叫，形成极致的喜剧反差。',
        ].join('\n'),
        highlights: ['5-asset reference sheet', '35mm practical puppet feel', 'ZH comedic timing'],
        durationSec: 20.04,
        width: 848,
        height: 480,
        aspectRatioLabel: '16:9',
        resolutionLabel: '480p',
        fps: 24,
        hasAudio: true,
        audioNote:
          'Mandarin deadpan dialogue ("那我打包。"), tavern ambience, and sudden orchestral swell',
        shotCountLabel: '4 shots',
        videoPath: `${KLING_45_PREFIX}/tavern-takeout/video.mp4`,
        posterWebpPath: `${KLING_45_PREFIX}/tavern-takeout/poster.webp`,
        posterAvifPath: `${KLING_45_PREFIX}/tavern-takeout/poster.avif`,
        inputs: [
          {
            webpPath: `${KLING_45_PREFIX}/tavern-takeout/input-1.webp`,
            role: 'Reference sheet (5 assets)',
            alt: 'Reference asset sheet depicting the panda-masked man, companion, medieval tavern, green bartender monster, and pink server monster',
          },
        ],
        creator: { name: '希希叔叔 / xixisusu', external: true },
      },
    ],
    relatedSeriesIds: ['kling/kling-4.0', 'kling/kling-image-4'],
    source: {
      url: 'https://kling.ai/',
      checkedAt: '2026-12-11',
      note: 'Curated from Kling 4.5 Preview showcase materials; public API endpoints and pricing are not yet released.',
    },
  },
];

export const previewModelSeries: PreviewModelSeries[] = rawPreviewModelSeries.map((entry) => ({
  ...entry,
  companyId: entry.providerId,
}));

export function getPreviewModelSeries(id: string): PreviewModelSeries | undefined {
  const normalized = id.trim().toLowerCase();
  return previewModelSeries.find((item) => item.id.toLowerCase() === normalized);
}

export function getModelProviderPreviewSeries(providerId: string): PreviewModelSeries[] {
  const normalized = providerId.trim().toLowerCase();
  return previewModelSeries.filter((item) => item.providerId.toLowerCase() === normalized);
}

/**
 * Validates preview model registry integrity without coupling preview models into executable
 * catalog routes. Enforces unique slugs, valid provider references, zero collision with live
 * series/models, valid featured/category links, and non-empty showcase entries.
 */
export function validatePreviewModels(
  providers: readonly Pick<ModelProvider, 'id'>[],
  liveSeries: readonly Pick<ModelSeries, 'id'>[],
  liveModels: readonly Pick<Model, 'id'>[],
): string[] {
  const errors: string[] = [];
  const providerIds = new Set(providers.map((item) => item.id));
  const liveSeriesIds = new Set(liveSeries.map((item) => item.id));
  const liveModelIds = new Set(liveModels.map((item) => item.id));
  const seenPreviewIds = new Set<string>();

  for (const preview of previewModelSeries) {
    if (!/^[a-z0-9-]+\/[a-z0-9._-]+$/.test(preview.id)) {
      errors.push(`Preview model id "${preview.id}" must follow "<provider>/<slug>" format.`);
    }
    if (seenPreviewIds.has(preview.id)) {
      errors.push(`Duplicate preview model id "${preview.id}".`);
    }
    seenPreviewIds.add(preview.id);

    if (!providerIds.has(preview.providerId)) {
      errors.push(
        `Preview model "${preview.id}" references unknown providerId "${preview.providerId}".`,
      );
    }
    if (!preview.id.startsWith(`${preview.providerId}/`)) {
      errors.push(
        `Preview model "${preview.id}" must share prefix with providerId "${preview.providerId}".`,
      );
    }
    if (liveSeriesIds.has(preview.id)) {
      errors.push(
        `Preview model "${preview.id}" collides with a live executable series in modelSeries. Remove it from previewModelSeries once live.`,
      );
    }
    if (liveModelIds.has(preview.id)) {
      errors.push(
        `Preview model "${preview.id}" collides with an executable model in catalog.models.`,
      );
    }

    for (const relatedId of preview.relatedSeriesIds) {
      if (!liveSeriesIds.has(relatedId)) {
        errors.push(
          `Preview model "${preview.id}" references unknown relatedSeriesId "${relatedId}".`,
        );
      }
    }

    const categoryIds = new Set<string>();
    for (const category of preview.categories) {
      if (categoryIds.has(category.id)) {
        errors.push(`Preview model "${preview.id}" has duplicate category "${category.id}".`);
      }
      categoryIds.add(category.id);
    }

    if (preview.showcase.length === 0) {
      errors.push(`Preview model "${preview.id}" must define at least one showcase clip.`);
    }

    const caseSlugs = new Set<string>();
    for (const clip of preview.showcase) {
      if (caseSlugs.has(clip.slug)) {
        errors.push(`Preview model "${preview.id}" has duplicate showcase slug "${clip.slug}".`);
      }
      caseSlugs.add(clip.slug);
      if (!categoryIds.has(clip.categoryId)) {
        errors.push(
          `Preview model "${preview.id}" clip "${clip.slug}" references unknown category "${clip.categoryId}".`,
        );
      }
      if (!clip.videoPath.startsWith('previews/') || !clip.posterWebpPath.startsWith('previews/')) {
        errors.push(
          `Preview model "${preview.id}" clip "${clip.slug}" media paths must be relative under "previews/".`,
        );
      }
      if (clip.width <= 0 || clip.height <= 0 || clip.durationSec <= 0) {
        errors.push(
          `Preview model "${preview.id}" clip "${clip.slug}" must specify positive width, height, and durationSec.`,
        );
      }
      if (!clip.creator.name.trim()) {
        errors.push(
          `Preview model "${preview.id}" clip "${clip.slug}" must specify creator attribution.`,
        );
      }
    }

    if (!caseSlugs.has(preview.featuredCaseSlug)) {
      errors.push(
        `Preview model "${preview.id}" featuredCaseSlug "${preview.featuredCaseSlug}" does not match any showcase clip.`,
      );
    }
  }

  return errors;
}
