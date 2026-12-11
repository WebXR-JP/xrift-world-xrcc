/**
 * Octahedral Impostor 用 GLSL チャンク（vendored from agargaro/octahedral-impostor, MIT）
 * 改変点: サンプル後に sRGB デコードを追加（アトラスは表示色のままリニアRTに保存されるため）
 */

/** ベイク用: アトラス書き込み用フラグメントシェーダ（albedo + normal/depth の MRT） */
export const atlasFragmentShader = /* glsl */ `
#define NORMAL
uniform vec3 diffuse;
uniform float opacity;
#if defined( FLAT_SHADED ) || defined( USE_BUMPMAP ) || defined( USE_NORMALMAP_TANGENTSPACE )
	varying vec3 vViewPosition;
#endif
#include <packing>
#include <normal_pars_fragment>
#include <bumpmap_pars_fragment>
#include <normalmap_pars_fragment>
#include <common>
#include <color_pars_fragment>
#include <alphamap_pars_fragment>
#include <alphatest_pars_fragment>
#include <alphahash_pars_fragment>
#ifdef USE_MAP
uniform sampler2D map;
#endif
varying vec2 vHighPrecisionZW;
varying vec2 vBakeUv;

layout(location = 0) out vec4 gAlbedo;
layout(location = 1) out vec4 gNormalDepth;

void main() {
	vec4 diffuseColor = vec4( diffuse, opacity );
	#ifdef USE_MAP
		diffuseColor *= texture2D( map, vBakeUv );
	#endif
	#include <color_fragment>
	#include <alphamap_fragment>
	#include <alphatest_fragment>
	#include <alphahash_fragment>

	if (diffuseColor.a <= 0.2) {
		discard;
	}

	#ifdef OPAQUE
		diffuseColor.a = 1.0;
	#endif
	gAlbedo = diffuseColor;

	gAlbedo = linearToOutputTexel( gAlbedo );

	#include <normal_fragment_begin>
	#include <normal_fragment_maps>

	float fragCoordZ = 0.5 * vHighPrecisionZW[ 0 ] / vHighPrecisionZW[ 1 ] + 0.5;
	gNormalDepth = vec4( packNormalToRGB( normal ), 1.0 - fragCoordZ );
}
`

/** ベイク用: アトラス書き込み用バーテックスシェーダ */
export const atlasVertexShader = /* glsl */ `
#define NORMAL
#if defined( FLAT_SHADED ) || defined( USE_BUMPMAP ) || defined( USE_NORMALMAP_TANGENTSPACE )
	varying vec3 vViewPosition;
#endif
#include <common>
#include <batching_pars_vertex>
#include <uv_pars_vertex>
#include <displacementmap_pars_vertex>
#include <normal_pars_vertex>
#include <color_pars_vertex>
varying vec2 vHighPrecisionZW;
varying vec2 vBakeUv;

void main() {
	// map は vBakeUv で直接サンプリングするため uv_vertex は使わない
	// （uv_vertex は USE_MAP 時に MAP_UV / mapTransform を要求してしまい、
	// 組み込みパイプラインなしの ShaderMaterial ではコンパイルエラーになる）
	#include <color_vertex>
	#include <batching_vertex>
	#include <beginnormal_vertex>
	#include <defaultnormal_vertex>
	#include <normal_vertex>
	#include <begin_vertex>
	#include <displacementmap_vertex>
	#include <project_vertex>

	vBakeUv = uv;
	vHighPrecisionZW = gl_Position.zw;
}
`

/** impostor: バーテックス側のパラメータ・八面体エンコード */
export const impostorParamsVertexShader = /* glsl */ `
#include <clipping_planes_pars_vertex>

uniform mat4 impostorTransform;
uniform float spritesPerSide;

flat varying vec4 vSpritesWeight;
flat varying vec2 vSprite1;
flat varying vec2 vSprite2;
flat varying vec2 vSprite3;
varying vec2 vSpriteUV1;
varying vec2 vSpriteUV2;
varying vec2 vSpriteUV3;

vec2 encodeDirection(vec3 direction) {
	#ifdef EZ_USE_HEMI_OCTAHEDRON

	vec3 octahedron = direction / dot(direction, sign(direction));
	return vec2(1.0 + octahedron.x + octahedron.z, 1.0 + octahedron.z - octahedron.x) * 0.5;

	#else

	// TODO: Implement full octahedral encoding
	return vec2(0.5);

	#endif
}

vec3 decodeDirection(vec2 gridIndex, vec2 spriteCountMinusOne) {
	vec2 gridUV = gridIndex / spriteCountMinusOne;

	#ifdef EZ_USE_HEMI_OCTAHEDRON

	vec3 position = vec3(gridUV.x - gridUV.y, 0.0, -1.0 + gridUV.x + gridUV.y);
	position.y = 1.0 - abs(position.x) - abs(position.z);

	#else

	// TODO: Implement full octahedral decoding
	return vec3(0.0, 1.0, 0.0);

	#endif

	return normalize(position);
}

void computePlaneBasis(vec3 normal, out vec3 tangent, out vec3 bitangent) {
	vec3 up = vec3(0.0, 1.0, 0.0);

	if (normal.y > 0.999)
		up = vec3(-1.0, 0.0, 0.0);

	#ifndef EZ_USE_HEMI_OCTAHEDRON
	if (normal.y < -0.999)
		up = vec3(1.0, 0.0, 0.0);
	#endif

	tangent = normalize(cross(up, normal));
	bitangent = cross(normal, tangent);
}

vec3 projectVertex(vec3 normal) {
	vec3 x, y;
	computePlaneBasis(normal, x, y);
	return x * position.x + y * position.y;
}

void computeSpritesWeight(vec2 gridFract) {
	vSpritesWeight = vec4(min(1.0 - gridFract.x, 1.0 - gridFract.y), abs(gridFract.x - gridFract.y), min(gridFract.x, gridFract.y), ceil(gridFract.x - gridFract.y));
}

vec2 projectToPlaneUV(vec3 normal, vec3 tangent, vec3 bitangent, vec3 cameraPosition, vec3 viewDir) {
	float denom = dot(viewDir, normal);

	float t = -dot(cameraPosition, normal) / denom;

	vec3 hit = cameraPosition + viewDir * t;
	vec2 uv = vec2(dot(tangent, hit), dot(bitangent, hit));
	return uv + 0.5;
}
`

/** impostor: フラグメント側のパラメータ・スプライト混合 */
export const impostorParamsFragmentShader = /* glsl */ `
#include <clipping_planes_pars_fragment>

uniform float spritesPerSide;
uniform float alphaClamp;

flat varying vec4 vSpritesWeight;
flat varying vec2 vSprite1;
flat varying vec2 vSprite2;
flat varying vec2 vSprite3;
varying vec2 vSpriteUV1;
varying vec2 vSpriteUV2;
varying vec2 vSpriteUV3;

#ifdef EZ_USE_NORMAL
vec3 blendNormals(vec2 uv1, vec2 uv2, vec2 uv3) {
	vec3 normalDepth1 = unpackRGBToNormal(texture2D(normalMap, uv1).rgb);
	vec3 normalDepth2 = unpackRGBToNormal(texture2D(normalMap, uv2).rgb);
	vec3 normalDepth3 = unpackRGBToNormal(texture2D(normalMap, uv3).rgb);

	return normalize(normalDepth1.xyz * vSpritesWeight.x + normalDepth2.xyz * vSpritesWeight.y + normalDepth3.xyz * vSpritesWeight.z);
}
#endif

// アトラスは表示色（sRGB 空間の値）のまま保存されているため、
// three のリニア出力パイプラインに合わせてサンプル後にデコードする
vec3 impostorSRGBToLinear(vec3 c) {
	return mix(
		pow(c * 0.9478672986 + vec3(0.0521327014), vec3(2.4)),
		c * 0.0773993808,
		lessThanEqual(c, vec3(0.04045))
	);
}

vec2 getUV(vec2 uv_f, vec2 frame, float frame_size) {
	uv_f = clamp(uv_f, vec2(0), vec2(1));
	vec2 uv_quad = frame_size * (frame + uv_f);
	uv_f = frame_size * (frame + uv_f);
	return clamp(uv_f, vec2(0), vec2(1));
}
`

/** impostor: map_fragment の代替（3スプライトのブレンド） */
export const impostorMapFragmentShader = /* glsl */ `
float spriteSize = 1.0 / spritesPerSide;

vec2 uv1 = getUV(vSpriteUV1, vSprite1, spriteSize);
vec2 uv2 = getUV(vSpriteUV2, vSprite2, spriteSize);
vec2 uv3 = getUV(vSpriteUV3, vSprite3, spriteSize);

vec4 sprite1, sprite2, sprite3;
float test = 1.0 - alphaClamp;

if (vSpritesWeight.x >= test) {

	sprite1 = texture(map, uv1);
	if (sprite1.a <= alphaClamp) discard;

	sprite2 = texture(map, uv2);
	sprite3 = texture(map, uv3);

} else if (vSpritesWeight.y >= test) {

	sprite2 = texture(map, uv2);
	if (sprite2.a <= alphaClamp) discard;

	sprite1 = texture(map, uv1);
	sprite3 = texture(map, uv3);

} else if (vSpritesWeight.z >= test) {

	sprite3 = texture(map, uv3);
	if (sprite3.a <= alphaClamp) discard;

	sprite1 = texture(map, uv1);
	sprite2 = texture(map, uv2);

} else {

	sprite1 = texture(map, uv1);
	sprite2 = texture(map, uv2);
	sprite3 = texture(map, uv3);

}

vec4 blendedColor = sprite1 * vSpritesWeight.x + sprite2 * vSpritesWeight.y + sprite3 * vSpritesWeight.z;

if (blendedColor.a <= alphaClamp) discard;

// ミップで透明部（黒）が混ざった分をアルファで割って補正してから
// sRGB デコードする（この補正がないと impostor が実物より暗くなる）
blendedColor = vec4(impostorSRGBToLinear(blendedColor.rgb / blendedColor.a), 1.0);
`

/** impostor: normal_fragment_begin の代替（MeshBasicMaterial では使われない） */
export const impostorNormalFragmentBeginShader = /* glsl */ `
// unlit impostor（MeshBasicMaterial）では法線は不要
`

/** impostor: fog_fragment の代替（fog の上限 IMP_FOG_CAP を適用できる） */
export const impostorFogFragmentShader = /* glsl */ `
#ifdef FOG
	float impFog = vFogDepth;
	#ifdef IMP_FOG_CAP
		impFog = min(impFog, IMP_FOG_CAP);
	#endif
	gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, impFog );
#endif
`

/** impostor: project_vertex の代替（カメラ方向から視点を選んでブレンド投影） */
export const impostorVertexShader = /* glsl */ `
vec2 spritesMinusOne = vec2(spritesPerSide - 1.0);

#if defined USE_INSTANCING || defined USE_INSTANCING_INDIRECT
mat4 transformedInstanceMatrix = instanceMatrix * impostorTransform;
vec3 cameraPosLocal = (inverse(transformedInstanceMatrix * modelMatrix) * vec4(cameraPosition, 1.0)).xyz;
#else
vec3 cameraPosLocal = (inverse(impostorTransform * modelMatrix) * vec4(cameraPosition, 1.0)).xyz;
#endif

vec3 cameraDir = normalize(cameraPosLocal);

vec3 projectedVertex = projectVertex(cameraDir);
vec3 viewDirLocal = normalize(projectedVertex - cameraPosLocal);

vec2 grid = encodeDirection(cameraDir) * spritesMinusOne;
vec2 gridFloor = min(floor(grid), spritesMinusOne);

vec2 gridFract = fract(grid);

computeSpritesWeight(gridFract);

vSprite1 = gridFloor;
vSprite2 = min(vSprite1 + mix(vec2(0.0, 1.0), vec2(1.0, 0.0), vSpritesWeight.w), spritesMinusOne);
vSprite3 = min(vSprite1 + vec2(1.0), spritesMinusOne);

vec3 spriteNormal1 = decodeDirection(vSprite1, spritesMinusOne);
vec3 spriteNormal2 = decodeDirection(vSprite2, spritesMinusOne);
vec3 spriteNormal3 = decodeDirection(vSprite3, spritesMinusOne);

vec3 planeX1, planeY1, planeX2, planeY2, planeX3, planeY3;
computePlaneBasis(spriteNormal1, planeX1, planeY1);
computePlaneBasis(spriteNormal2, planeX2, planeY2);
computePlaneBasis(spriteNormal3, planeX3, planeY3);

vSpriteUV1 = projectToPlaneUV(spriteNormal1, planeX1, planeY1, cameraPosLocal, viewDirLocal);
vSpriteUV2 = projectToPlaneUV(spriteNormal2, planeX2, planeY2, cameraPosLocal, viewDirLocal);
vSpriteUV3 = projectToPlaneUV(spriteNormal3, planeX3, planeY3, cameraPosLocal, viewDirLocal);

vec4 mvPosition = vec4(projectedVertex, 1.0);

#if defined USE_INSTANCING || defined USE_INSTANCING_INDIRECT
	mvPosition = transformedInstanceMatrix * mvPosition;
#else
	mvPosition = impostorTransform * mvPosition;
#endif

mvPosition = modelViewMatrix * mvPosition;

gl_Position = projectionMatrix * mvPosition;
`
