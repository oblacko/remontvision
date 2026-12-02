import { roomTypeByName } from './roomtypes.js';

// Словарь fallback-описаний стилей для быстрой генерации; ранее жил в openrouter.js (оттуда удалён).
export const STYLES = {
  'Современный': 'modern minimalist interior, clean architectural lines, handleless matte cabinetry, warm layered lighting, refined materials, calm neutral palette',
  'Светлый': 'bright airy interior, white and light wood palette, lots of natural light, scandinavian, warm and calm',
  'Тёмный': 'moody dark interior, deep graphite and walnut, layered warm lighting, premium hotel feel',
  'Классика': 'classic interior, elegant moldings, warm wood, brass details, timeless proportions',
  'Скандинавский': 'scandinavian interior, light oak, white walls, linen, soft natural light, functional minimalism',
  'Лофт': 'industrial loft, exposed concrete or brick, black metal, warm wood, large windows, raw textures',
  'Джапанди': 'japandi interior, warm minimalism, natural oak, linen, wabi-sabi, calm earthy palette',
  'Неоклассика': 'neoclassical interior, elegant wall moldings, warm neutrals, subtle brass, timeless',
  'Минимализм': 'minimalist interior, clean lines, neutral palette, hidden storage, soft indirect lighting',
  'Тёмный модерн': 'dark modern interior, graphite and walnut, moody lighting, premium materials, dramatic contrast',
  'Бохо': 'bohemian interior, layered textiles, rattan, plants, warm earthy colors, relaxed artisanal styling',
  'Ар-деко': 'art deco interior, brass, velvet, geometric patterns, rich jewel tones',
  'Кантри': 'country interior, natural wood, cozy textiles, warm rustic details, handmade character',
  'Ваби-саби': 'wabi-sabi interior, rough lime plaster, clay, reclaimed wood, undyed linen, raw stone, imperfection, 2200–2700K soft light',
  'Органик модерн': 'organic modern interior, clean curved silhouettes, travertine, white oak, bouclé, linen, rattan, warm indirect 2700–3000K light',
  'Тёплый минимализм': 'warm minimalist interior, off-white and greige, hidden storage, pale wood, textured plaster, one saturated accent, 2700–3000K indirect light',
  'Биофильный': 'biophilic interior, living wall, abundant plants, warm wood, textured stone, cork and jute, full-spectrum daylight with 3000K evening light',
  'Современная классика': 'modern heritage interior, updated moldings and paneling, warm white and tobacco, walnut, velvet, marble, unlacquered brass, layered 2700K light',
  'Новый максимализм': 'new maximalist interior, curated jewel tones, velvet, silk, brass, dark wood, gallery wall, layered dramatic 2700K light',
  'Средиземноморский модерн': 'Mediterranean modern interior, warm lime plaster, terracotta, arches, rattan, linen, unglazed ceramics, warm 3000–3500K light',
  'Референс пользователя': 'the uploaded style reference',
};

/**
 * Собирает короткий универсальный промт для базовой генерации finished interior.
 *
 * @param {object} options
 * @param {string} [options.style='']
 * @param {string} [options.styleDescription='']
 * @param {string} [options.roomType='Другое']
 * @param {boolean} [options.keepFurniture=true]
 * @param {string} [options.concept='']
 * @param {string} [options.styleRef='']
 * @param {{width?:number,length?:number,height?:number,orientation?:string,bedLength?:number}|null} [options.dimensions=null]
 * @returns {string}
 */
export function buildFastPrompt({
  style = '',
  styleDescription = '',
  roomType = 'Другое',
  keepFurniture = true,
  concept = '',
  styleRef = '',
  dimensions = null,
} = {}) {
  const room = roomTypeByName(roomType);
  const roomName = room?.prompt || 'room';
  const styleLine = styleDescription || STYLES[style] || STYLES['Современный'];

  const task = `TASK\nRedesign the SAME ${roomName} in the photo into a finished${style ? ` ${style}` : ''} interior. Keep the identical camera, architecture and room proportions; change finishes, furniture, lighting and decor.\nThe result must look like a completed designer renovation: warm, lived-in and ready to move in.`;

  const architectureLock = 'ARCHITECTURE LOCK\nThis is the same physical room from the same camera position. Preserve exactly: camera position, framing and perspective; room volume, ceiling height and wall planes; every window and door (count, size, position); built-ins (wardrobes, niches, kitchen cabinets, shelving); the position of outlets, switches, radiators and plumbing. If radiators are visible, conceal them behind a ventilated grille matching the walls. If a design idea conflicts with the architecture, change the finish or decor instead.';

  const styleBlock = `STYLE\n${styleLine}`;
  const conceptBlock = concept ? `CONCEPT\nInterpret the style through this design concept: ${concept}` : '';
  const styleRefBlock = styleRef || '';

  const roomBlock = `ROOM\n${room?.fast || 'Keep the room purpose exactly as in the source photo.'}`;

  const furnitureBlock = keepFurniture
    ? 'FURNITURE\nKeep the existing furniture in place; restyle or replace pieces where they stand.'
    : 'FURNITURE\nFurnish the room from scratch: a complete, believable layout with 60–90 cm walkways, clear of windows, doors and radiators.';

  const finishedInterior = 'FINISHED INTERIOR\nDesign a finished, comfortable home interior, not a showroom: every wall works (storage, art or light), storage is invented to fit the room, furniture fits the real proportions, warm layered 2700–3000K lighting, textiles, art and personal decor. Nothing bare, nothing half-done — a room someone could move into today.';

  const output = 'OUTPUT\nPhotorealistic editorial interior photograph with natural materials and light. It must look like a real photograph, not a 3D render or CGI.';

  let dimensionsBlock = '';
  if (dimensions) {
    const width = Number(dimensions.width);
    const length = Number(dimensions.length);
    const height = Number(dimensions.height);
    if (width > 0 && length > 0 && height > 0) {
      dimensionsBlock = `DIMENSIONS\nThe room is ${width} × ${length} m, ceiling ${height} m. Scale all furniture to these real dimensions.`;
    }
  }

  const blocks = [
    task,
    architectureLock,
    styleRefBlock,
    styleBlock,
    conceptBlock,
    roomBlock,
    furnitureBlock,
    finishedInterior,
    dimensionsBlock,
    output,
  ].filter(Boolean);

  return blocks.join('\n\n');
}
