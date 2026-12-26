// Fine grain for the ground and the trunks, only while textures are on (getTextures).
// The greys only multiply the game's own colours, and each averages 1, so the
// picture gets no brighter or darker overall.
import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, type IUniform } from 'three';

/** Four square greys in one strip, top to bottom: bark, grass, stone, mud. Linear light, 128 = unchanged. */
const STRIP = '/images/surface-detail.webp';
const UNCHANGED = 128;

function finish(texture: DataTexture): DataTexture {
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4; // the ground is mostly seen at a slant
  texture.needsUpdate = true;
  return texture;
}

/** r = bark, g = grass, b = stone, a = mud. Plain grey until the picture is there. */
const detailMap: IUniform<DataTexture> = { value: finish(new DataTexture(new Uint8Array(4).fill(UNCHANGED), 1, 1)) };
let loading = false;

async function load() {
  const image = new Image();
  image.src = STRIP;
  await image.decode();
  const size = image.naturalWidth;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('no 2d canvas');
  // One channel each, packed here: a picture file would store a fourth one as
  // transparency, which browsers and lossy formats do not keep exact.
  const packed = new Uint8Array(size * size * 4);
  for (let channel = 0; channel < 4; channel++) {
    context.drawImage(image, 0, -channel * size);
    const { data } = context.getImageData(0, 0, size, size);
    for (let i = 0; i < data.length; i += 4) packed[i + channel] = data[i];
  }
  detailMap.value = finish(new DataTexture(packed, size, size));
}

/** The shared uniform; the first call starts the download. */
export function detailUniform(): IUniform<DataTexture> {
  if (!loading) {
    loading = true;
    load().catch((error) => {
      loading = false; // the next match tries again
      console.error(`[graphics] could not load ${STRIP}`, error);
    });
  }
  return detailMap;
}

/** Turns a sample into the factor to multiply a colour by. */
export const DETAIL_SCALE = (255 / UNCHANGED).toFixed(5);
/** World units from the camera over which the grain fades out, before it can shimmer or show its repeat. */
export const DETAIL_FADE = 'smoothstep(45.0, 120.0, length(vViewPosition))';
