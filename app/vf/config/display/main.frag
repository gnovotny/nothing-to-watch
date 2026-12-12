#version 300 es

precision highp float;
precision highp int;

#define PI 3.14159265359
#define TAU 2.0 * PI
#define FLOAT_INF uintBitsToFloat(0x7f800000u)
#define EPSILON .0001

#define NUM_CELLS_SCALE_BASELINE 50000.
#define TRANSPARENCY 0
#define Y_SCALE 1.
#define X_SCALE 1.

#define DYNAMIC_MAX_NEIGHBORS 0
#define MAX_NEIGHBORS_LEVEL_1 8u
#define MAX_NEIGHBORS_LEVEL_2 24u
#define MAX_NEIGHBORS_LEVEL_3 48u

#define DOUBLE_INDEX_POOL 1
#define DOUBLE_INDEX_POOL_EDGES 1
#define DOUBLE_INDEX_POOL_BUFFER 0
#define PIXEL_SEARCH 1
#define PIXEL_SEARCH_RADIUS 16.
#define PIXEL_SEARCH_RANDOM_DIR 0
#define PIXEL_SEARCH_FULL_RANDOM 0

#define BULGE 1
#define BULGE_BLENDING 1
#define BULGE_BLEND_MODE 0
#define BULGE_BASE_STRENGTH .5
#define BULGE_BASE_RADIUS 1.

#define NOISE 1
#define NOISE_OCTAVE 1
#define NOISE_OCTAVE_LARGE_SCALE 1.
#define NOISE_OCTAVE_LARGE_AMPLITUDE_MOD 0.05
#define NOISE_OCTAVE_MEDIUM_SCALE 0.
#define NOISE_OCTAVE_MEDIUM_AMPLITUDE_MOD 0.
#define NOISE_OCTAVE_SMALL_SCALE 0.
#define NOISE_OCTAVE_SMALL_AMPLITUDE_MOD 0.
#define NOISE_CENTER_OFFSET 1

#define RIPPLE 1
#define RIPPLE_RADIUS 2.0
#define RIPPLE_STRENGTH 0.02
#define RIPPLE_FREQUENCY 30.0
#define RIPPLE_SPEED 2.
#define RIPPLE_DECAY .75

#define WEIGHTED_DIST 1
#define WEIGHT_OFFSET_SCALE 0.25
#define WEIGHT_OFFSET_SCALE_MEDIA_MOD 9.25
#define X_DIST_SCALING 1
#define WEIGHTED_X_DIST_SCALING 1
#define DEFAULT_BASE_X_DIST_SCALE 1.5
#define DEFAULT_WEIGHTED_X_DIST_SCALE 1.5
#define X_DIST_SCALING_EDGE_ASPECT_CORRECTION 1 // sometimes looks better without it due to extreme vertical elongation and small sizes

#define MEDIA_ENABLED 1
#define PRECOMPUTE_MEDIA_BOUNDS 0
#define MEDIA_HIDDEN 0
#define MEDIA_GAMMA_CONVERSION_FACTOR 2
#define MEDIA_GRAYSCALE 0
#define MEDIA_BICUBIC_FILTER 0
#define MEDIA_BBOX_ADJUSTMENT_SCALE 1.
#define MEDIA_BBOX_EDGE_BORDER_COMPENSATION 1
#define MEDIA_LOCKED_ASPECT 1
#define MEDIA_ASPECT 1.5
#define MEDIA_ROTATE 0
#define MEDIA_ROTATE_FACTOR 1.
#define MEDIA_BULGE_MODE 0 // todo other media bulge modes
#define MEDIA_BBOX_OVERFLOW_MODE 3 // 0 = debug (red), 1 = clamp edges, 2 = tiles, 3 = flipped tiles

#define EDGES_VISIBLE 1
#define EDGE_SMIN_SCALING 1
#define EDGE_SMIN_SCALING_COMPENSATION 0 // switch this on when doing heavy rounding in 3d?
#define EDGE_CELL_SCALING 1
#define EDGE_CELL_SCALING_MODE 0 // mode 1 = media boxes if media enabled
#define EDGE_BORDER_THICKNESS_BASE 0.075
#define EDGE_CELL_SCALING_BORDER_THICKNESS 0
//#define EDGE_BORDER_THICKNESS_MIN 0.
//#define EDGE_BORDER_THICKNESS_MAX 1.
#define EDGE_BORDER_SMOOTHNESS_BASE 0.95 // defined as a percentage of border thickness
#define EDGE_CELL_SCALING_BORDER_SMOOTHNESS 0
//#define EDGE_BORDER_SMOOTHNESS_MIN 0.
//#define EDGE_BORDER_SMOOTHNESS_MAX 1.
//#define EDGE_BORDER_ROUNDNESS_BASE 0.055
#define EDGE_BORDER_ROUNDNESS_BASE 0.155
#define EDGE_CELL_SCALING_BORDER_ROUNDNESS 1
//#define EDGE_BORDER_ROUNDNESS_MIN 0.
//#define EDGE_BORDER_ROUNDNESS_MAX 1.

#define POST_UNWEIGHTED_EFFECT 1
#define POST_UNWEIGHTED_MOD_OPACITY 1.
#define POST_UNWEIGHTED_MOD_GRAYSCALE 0.75

uniform highp sampler2D uCellCoordsTexture;
uniform highp sampler2D uVoroIndexBufferTexture;
uniform highp sampler2D uVoroIndexBuffer2Texture;
uniform highp usampler2D uCellNeighborsTexture;
uniform highp usampler2D uCellNeighborsAltTexture;
uniform highp sampler2D uCellWeightsTexture;
uniform highp usampler2D uCellMediaVersionsTexture;
uniform highp usampler2D uCellIdMapTexture;

uniform mediump sampler2DArray uMediaV0Texture;
uniform mediump sampler2DArray uMediaV1Texture;
uniform mediump sampler2DArray uMediaV2Texture;
uniform mediump sampler2DArray uMediaV3Texture;
uniform ivec3 iStdMediaVersionNumCols;
uniform ivec3 iStdMediaVersionNumRows;
uniform ivec3 iStdMediaVersionNumLayers;
uniform int iVirtMediaVersionNumCols;
uniform int iVirtMediaVersionNumRows;
uniform int iVirtMediaVersionNumLayers;

uniform vec3 iResolution;
uniform int iNumCells;
uniform int iLatticeRows;
uniform int iLatticeCols;
uniform float fLatticeCellWidth;
uniform float fLatticeCellHeight;
uniform int iFocusedIndex;
uniform float iTime;
uniform int iForcedMaxNeighborLevel;
uniform float fBorderRoundnessMod;
uniform float fBorderSmoothnessMod;
uniform float fBorderThicknessMod;
uniform float fCenterForceBulgeStrength;
uniform float fCenterForceBulgeRadius;
uniform float fWeightOffsetScaleMod;
uniform float fWeightOffsetScaleMediaMod;
uniform vec3 fBaseColor;
uniform vec2 fPointer;
uniform vec2 fCenterForce;
uniform float fCenterForceStrengthMod;
uniform vec2 fCenterForce2;
uniform float fCenterForceStrengthMod2;
uniform vec2 fCenterForce3;
uniform float fCenterForceStrengthMod3;
uniform bool bDrawEdges;
uniform bool bVoroEdgeBufferOutput;
uniform float fPixelSearchRadiusMod;
uniform float fUnweightedEffectMod;
uniform float fBaseXDistScale;
uniform float fWeightedXDistScale;
uniform bool bMediaDistortion;
uniform float fMediaBboxScale;
uniform float fRippleMod;
uniform float fNoiseOctaveMod;
uniform float fNoiseCenterOffsetMod;

in vec2 vUv;

#ifdef MEDIA_BOUNDS_PASS
layout(location = 0) out vec4 boundsColor;
layout(location = 1) out vec4 siteColor;
layout(location = 2) out vec4 tileColor;
#else
uniform highp sampler2D uMediaBoundsTexture;
uniform highp sampler2D uCellSiteTexture;
uniform highp sampler2D uMediaTileTexture;
layout(location = 0) out vec4 voroIndexBufferColor;
layout(location = 1) out vec4 outputColor;
layout(location = 2) out vec4 voroEdgeBufferColor;
#if DOUBLE_INDEX_POOL == 1 && DOUBLE_INDEX_POOL_BUFFER == 1
    layout(location = 3) out vec4 voroIndexBuffer2Color;
#endif

#endif

struct Plot {
    uvec4 indices;
    uvec4 indices2;
    vec2 edge;
    float edgeStep;
    vec2 mediaUv;
    float cellScale;
    float weight;
    float bulgeFactor;
    float mediaBulgeFactor;
    bool debugFlag;
};

const vec3 GRAYSCALE_LUMCOEFF = vec3(0.2125, 0.7154, 0.0721);
const vec4 GRAYSCALE_DUOTONE_DARK = vec4(0.125, 0.125, 0.133, 1);
const vec4 GRAYSCALE_DUOTONE_LIGHT = vec4(0.769, 0.729, 0.69, 1);

vec3 linearToGamma(in vec3 value, in float factor) {
    return vec3(pow(value.xyz, vec3(1.0 / factor)));
}

vec3 gammaToLinear(in vec3 value, in float factor) {
    return vec3(pow(value.xyz, vec3(factor)));
}

vec3 toGrayscale(vec3 c, float factor) {
    c = linearToGamma(c, float(MEDIA_GAMMA_CONVERSION_FACTOR));
    vec3 gray = vec3(dot(GRAYSCALE_LUMCOEFF, c));
    vec3 duotone = mix(GRAYSCALE_DUOTONE_DARK.rgb, GRAYSCALE_DUOTONE_LIGHT.rgb, gray);
    c = mix(c, duotone, factor);
    c = gammaToLinear(c, float(MEDIA_GAMMA_CONVERSION_FACTOR));
    return c;
}

#if MEDIA_BICUBIC_FILTER == 1
    // Cubic function for interpolation
    vec4 cubic(float v) {
        vec4 n = vec4(1.0, 2.0, 3.0, 4.0) - v;
        vec4 s = n * n * n;
        float x = s.x;
        float y = s.y - 4.0 * s.x;
        float z = s.z - 4.0 * s.y + 6.0 * s.x;
        float w = 6.0 - x - y - z;
        return vec4(x, y, z, w) * (1.0/6.0);
    }

    vec4 bicubicFilter(mediump sampler2DArray tex, vec3 texCoord, vec2 texSize) {
        vec2 invTexSize = 1.0 / texSize;
        texCoord.xy = texCoord.xy * texSize - 0.5;

        vec2 fxy = fract(texCoord.xy);
        texCoord.xy -= fxy;

        vec4 xcubic = cubic(fxy.x);
        vec4 ycubic = cubic(fxy.y);

        vec4 c = texCoord.xxyy + vec2(-0.5, 1.5).xyxy;

        vec4 s = vec4(xcubic.xz + xcubic.yw, ycubic.xz + ycubic.yw);
        vec4 offset = c + vec4(xcubic.yw, ycubic.yw) / s;

        offset *= invTexSize.xxyy;

        vec4 sample0 = texture(tex, vec3(offset.xz, float(texCoord.z)));
        vec4 sample1 = texture(tex, vec3(offset.yz, float(texCoord.z)));
        vec4 sample2 = texture(tex, vec3(offset.xw, float(texCoord.z)));
        vec4 sample3 = texture(tex, vec3(offset.yw, float(texCoord.z)));

        float sx = s.x / (s.x + s.y);
        float sy = s.z / (s.z + s.w);

        return mix(mix(sample3, sample2, sx), mix(sample1, sample0, sx), sy);
    }
#endif

#if NOISE == 1

// Improved noise function (simplified Perlin-like noise)
vec3 permute(vec3 x) {
    return mod(((x * 34.0) + 1.0) * x, 289.0);
}

float snoise(vec2 v) {
    const vec4 C = vec4(0.211324865405187, 0.366025403784439, -0.577350269189626, 0.024390243902439);
    vec2 i = floor(v + dot(v, C.yy));
    vec2 x0 = v - i + dot(i, C.xx);
    vec2 i1;
    i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
    vec4 x12 = x0.xyxy + C.xxzz;
    x12.xy -= i1;

    i = mod(i, 289.0);
    vec3 p = permute(permute(i.y + vec3(0.0, i1.y, 1.0)) + i.x + vec3(0.0, i1.x, 1.0));

    vec3 m = max(0.5 - vec3(dot(x0, x0), dot(x12.xy, x12.xy), dot(x12.zw, x12.zw)), 0.0);
    m = m * m;
    m = m * m;

    vec3 x = 2.0 * fract(p * C.www) - 1.0;
    vec3 h = abs(x) - 0.5;
    vec3 ox = floor(x + 0.5);
    vec3 a0 = x - ox;

    m *= 1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h);

    vec3 g;
    g.x = a0.x * x0.x + h.x * x0.y;
    g.yz = a0.yz * x12.xz + h.yz * x12.yw;
    return 130.0 * dot(m, g);
}

#if NOISE_OCTAVE == 1
// Multi-octave noise
float fbm(vec2 p, float time) {
    float value = 0.0;
    float amplitude = 0.5;
    float frequency = 1.0;

    float largeOctaveScale = NOISE_OCTAVE_LARGE_SCALE;
    float mediumOctaveScale = NOISE_OCTAVE_MEDIUM_SCALE;
    float smallOctaveScale = NOISE_OCTAVE_SMALL_SCALE;
    if (largeOctaveScale > 0.) {
        // First octave - large scale features
        value += amplitude * NOISE_OCTAVE_LARGE_AMPLITUDE_MOD * snoise(p * frequency * largeOctaveScale + vec2(time * 0.3, time * 0.2));
    }

    amplitude *= 0.5;
    frequency *= 2.0;

    if (mediumOctaveScale > 0.) {
        // First octave - large scale features
        value += amplitude * NOISE_OCTAVE_MEDIUM_AMPLITUDE_MOD * snoise(p * frequency * mediumOctaveScale + vec2(time * 0.5, -time * 0.3));
    }

    amplitude *= 0.5;
    frequency *= 2.0;

    if (smallOctaveScale > 0.) {
        // First octave - large scale features
        value += amplitude * NOISE_OCTAVE_SMALL_AMPLITUDE_MOD * snoise(p * frequency * smallOctaveScale + vec2(-time * 0.7, time * 0.6));
    }

    return value;
}
#endif

#if NOISE_CENTER_OFFSET == 1
vec2 getNoisyCenterOffset(vec2 p, float scale, float intensity, float time) {
    // Use different noise samples for x and y components
    float noiseX = snoise(p * scale + vec2(time * 0.4, 100.0));
    float noiseY = snoise(p * scale + vec2(100.0, time * 0.3));
    return vec2(noiseX, noiseY) * intensity;
}
#endif
#endif

#if PIXEL_SEARCH
#if PIXEL_SEARCH_RANDOM_DIR == 1
uint hash(inout uint x) {
    x ^= x >> 16;
    x *= 0x7feb352dU;
    x ^= x >> 15;
    x *= 0x846ca68bU;
    x ^= x >> 16;

    return x;
}

float randomFloat(inout uint state) {
    return float(hash(state)) / 4294967296.0;
}

vec2 randomDir(inout uint state) {
    float z = randomFloat(state) * 2.0 - 1.0;
    float a = randomFloat(state) * TAU;
    float r = sqrt(1.0f - z * z);
    float x = r * cos(a);
    float y = r * sin(a);
    return vec2(x, y);
}
#endif
#if PIXEL_SEARCH_FULL_RANDOM == 1
uint wrap1d(uint flatId) {
    return flatId % uint(iNumCells);
}

vec2 wrap2d(vec2 id, vec2 resolution) {
    return fract(id / resolution) * resolution;
}

uint to1d(vec2 id, vec2 resolution) {
    return uint(id.x + id.y * resolution.x);
}

ivec2 to2d(uint flatId, ivec2 resolution) {
    return ivec2(flatId, flatId / uint(resolution.x)) % resolution;
}

uint murmur3( in uint u )
{
    u ^= ( u >> 16 ); u *= 0x85EBCA6Bu;
    u ^= ( u >> 13 ); u *= 0xC2B2AE35u;
    u ^= ( u >> 16 );

    return u;
}

uint rngSeed = 314159265u;

uint xorshift(in uint value) {
    value ^= value << 13;
    value ^= value >> 17;
    value ^= value << 5;
    return value;
}

float xorshiftFloat(uint state) {
    return float(xorshift(state)) / float(0xffffffffU);
}

uint nextUint() {
    rngSeed = xorshift(rngSeed);
    return rngSeed;
}

float nextFloat() {
    return float(nextUint()) / float(uint(-1));
}
#endif
#endif

float cheapSqrt(float a) {
    return 1./inversesqrt(a);
}

// commutative smoothmin
float cSmin(float a, float b, float r)
{
    float f = max(0., 1. - abs(b - a)/r);
    return min(a, b) - r*.25*f*f;
}

// polynomial-based smoothmin
float smin( float a, float b, float k )
{
    float h = clamp( 0.5+0.5*(b-a)/k, 0.0, 1.0 );
    return mix( b, a, h ) - k*h*(1.0-h);
}

// exponential-based smooth minimum function, associative and commutative
float sminExp(float a, float b, float k)
{
    float res = exp(-k*a) + exp(-k*b);
    return -log(res)/k;
}

// smooth abs, equivalent to -smin(x, -x, r) - r*.25
float sabs(float x, float r)
{
    float f = max(0.,1.-abs(x + x)/r);
    return abs(x) + r*.25*(f*f - 1.);
}

float smax( float a, float b, float k ) {
    return -smin(-a, -b, k);
}

float dot2(vec2 p) {
    return dot(p,p);
}

#ifdef DIST_METRIC
float minkowskiDist(vec2 a) {
    float p = 1.5;
    vec2 diff = abs(a);
    return pow(pow(diff.x, p) + pow(diff.y, p), 1.0 / p);
}

float chebyshevDist(vec2 a) {
    vec2 diff = abs(a);
    return max(diff.x, diff.y);
}

float manhattanDist(in vec2 a) {
    a = abs(a);
    return a.x+a.y;
//    return (a.x+a.y)*.7071;
}

float expManhattanDist(in vec2 a) {
    float exponent = 1.5; // Change this to control the degree of rounding
    return pow(manhattanDist(a), exponent);
}

float euclideanDist(vec2 a) {
    return dot2(a);
}

float expEuclideanDist(vec2 a) {
    return  pow(dot2(a),1.5);
}

float customMinkowskiDistTest(vec2 a) {
    float p = 2.5;
    vec2 diff = abs(a);
    return pow((pow(diff.x, p) + pow(diff.y, p)), 1.0 / p*p+.25);
}

float customHybridDistTest(vec2 a) {
    return mix(manhattanDist(a), customMinkowskiDistTest(a), 0.75);
}

float chaosMinkowskiDist(vec2 a) {
    float p = 1.75;
    vec2 diff = abs(a);
    return pow((pow(diff.x, p) + pow(diff.y, p)), 1.3);
}

#endif

float dist(vec2 a, vec2 b) {
    #ifdef DIST_METRIC
    return DIST_METRIC(a - b);
    #else
    return dot2(a - b);
    #endif
}

float edgeLen(in vec2 x, in vec2 p1, in vec2 p2) {
    return (dist(x, p1)-dist(x, p2))/pow(dist(p2, p1),.5);
}

// Converts an integer into a pseudo-random float between 0.0 and 1.0
float randomColorChannel(uint seed) {
    return fract(sin(float(seed) * 78.233) * 43758.5453123);
}

float getBaseXDistScale() {
    return fBaseXDistScale > 0. ? fBaseXDistScale : DEFAULT_BASE_X_DIST_SCALE;
}

float getWeightedXDistScale() {
    return fWeightedXDistScale > 0. ? fWeightedXDistScale : DEFAULT_WEIGHTED_X_DIST_SCALE;;
}

float getXDistScale(float weight) {
    float baseXDistScale = getBaseXDistScale();
    #if WEIGHTED_X_DIST_SCALING == 1
        return baseXDistScale + weight * (getWeightedXDistScale() - baseXDistScale);
    #else
        return baseXDistScale;
    #endif
}

float dist(vec2 p1, vec2 p2, float weight, float weightOffset) {
    vec2 v = p1 - p2;

    #if X_DIST_SCALING == 1
        float scaleX = getXDistScale(weight);
        v.x *= scaleX; // Apply less x weight for vertical elongation
    #endif

    #ifdef DIST_METRIC
        float dist = DIST_METRIC(v);
    #else
        float dist = dot2(v);
    #endif

    #if WEIGHTED_DIST == 1
        dist -= weightOffset;
    #endif
    return dist;
}

bool indexIsUndefined(uint id) {
    return id == uint(-1);
}

#if PRECOMPUTE_MEDIA_BOUNDS == 1 && !defined(MEDIA_BOUNDS_PASS)
ivec2 cellCachePixel(uint index) {
    const uint width = uint(CELL_CACHE_WIDTH);
    return ivec2(index % width, index / width);
}

// XY = position, Z = weight, W = packed layer and atlas version.
vec4 cachedSite(uint index) {
    return texelFetch(uCellSiteTexture, cellCachePixel(index), 0);
}
#endif

// All per-cell textures use the same square layout.
ivec2 cellDataPixel(uint index) {
    const uint width = uint(CELL_DATA_WIDTH);
    return ivec2(index % width, index / width);
}

uint cellIdMapTexData(uint index) {
    return texelFetch(uCellIdMapTexture, cellDataPixel(index), 0).r;
}

uvec2 mediaVersionTexData(uint index) {
    return texelFetch(uCellMediaVersionsTexture, cellDataPixel(index), 0).rg;
}

float weightTexData(uint index) {
    return texelFetch(uCellWeightsTexture, cellDataPixel(index), 0).r;
}

uint neighborsTexData(uint index) {
    const uint width = uint(NEIGHBOR_DATA_WIDTH);
    return texelFetch(uCellNeighborsTexture, ivec2(index % width, index / width), 0).r;
}

vec2 coordsTexData(uint index) {
    return texelFetch(uCellCoordsTexture, cellDataPixel(index), 0).rg;
}

vec2 rawCoords(in vec2 screenCoords) {
    return vec2(screenCoords.x, iResolution.y - screenCoords.y);
}

vec2 normalizeCoords(in vec2 screenCoords) {
    return (screenCoords / iResolution.xy) * 2.0 - 1.0;
}

float aspectCoordsDenominator;
void initAspectCoordsDenominator() {
    aspectCoordsDenominator = max(min(iResolution.x, iResolution.y), max(iResolution.x, iResolution.y) * 0.5);
}

vec2 aspectCoords(in vec2 screenCoords) {
    return (screenCoords*2.0-iResolution.xy) / aspectCoordsDenominator;
}

vec2 fetchRawCellCoords(uint i) {
    #if PRECOMPUTE_MEDIA_BOUNDS == 1 && !defined(MEDIA_BOUNDS_PASS)
        return rawCoords(cachedSite(i).xy);
    #else
        return rawCoords(coordsTexData(i));
    #endif
}

vec2 fetchAspectCellCoords(uint i) {
    return aspectCoords(fetchRawCellCoords(i));
}

vec2 fetchNormalizedCellCoords(uint i) {
    return normalizeCoords(fetchRawCellCoords(i));
}

vec4 cellCoordsFromRaw(vec2 position) {
    return vec4(aspectCoords(position), normalizeCoords(position));
}

vec4 fetchCellCoords(uint i) {
    return cellCoordsFromRaw(fetchRawCellCoords(i));
}

vec2 fragCoords() {
    vec2 fragCoord = gl_FragCoord.xy / iResolution.z;
    fragCoord.y /= Y_SCALE;
    fragCoord.x /= X_SCALE;
    return fragCoord;
}

vec2 pCoords() {
    return aspectCoords(fragCoords());
}

vec2 normalizedPCoords() {
    return normalizeCoords(fragCoords());
}

/* GLOBALS */
float resolutionScale;
void initResolutionScale() {
//    resolutionScale = length(iResolution.xy) / 1000.0;
    resolutionScale = length(iResolution.xy*iResolution.z) / 1500.0;

    // resolutionScale = max(iResolution.x, iResolution.y) / 800.0; // based on largest dimension
    // resolutionScale = sqrt(iResolution.x * iResolution.y) / 600.0; // based on area (gives more weight to resolution changes)

    // resolutionScale = clamp(resolutionScale, 0.5, 1.5);
    resolutionScale = cheapSqrt(resolutionScale);
}

float numCellsScale;
void initNumCellsScale() {
    numCellsScale = NUM_CELLS_SCALE_BASELINE / float(iNumCells);
    numCellsScale = cheapSqrt(numCellsScale);
}

vec2 centerForce;
vec2 centerForceCoords;
vec2 centerForceNCoords;
#if BULGE_BLENDING == 1
vec2 centerForce2;
vec2 centerForceCoords2;
vec2 centerForce3;
vec2 centerForceCoords3;
#endif
void initCenterForce() {
    centerForce = rawCoords(fCenterForce);
    centerForceCoords = aspectCoords(centerForce);
    centerForceNCoords = normalizeCoords(centerForce);

    #if NOISE == 1 && NOISE_CENTER_OFFSET == 1
        if (fNoiseCenterOffsetMod > 0.) {
            centerForceCoords += getNoisyCenterOffset(centerForceCoords, 1., 0.125, iTime * 0.5) * 0.1 * fNoiseCenterOffsetMod;
        }
    #endif

    #if BULGE_BLENDING == 1
        centerForce2 = rawCoords(fCenterForce2);
        centerForceCoords2 = aspectCoords(centerForce2);
        centerForce3 = rawCoords(fCenterForce3);
        centerForceCoords3 = aspectCoords(centerForce3);

        #if NOISE == 1 && NOISE_CENTER_OFFSET == 1
            if (fNoiseCenterOffsetMod > 0.) {
                centerForceCoords2 += getNoisyCenterOffset(centerForceCoords, 1., 0.5, iTime * 0.5) * 0.1 * fNoiseCenterOffsetMod;
                centerForceCoords3 += getNoisyCenterOffset(centerForceCoords, 1., 1., iTime * 0.5) * 0.1 * fNoiseCenterOffsetMod;
            }
        #endif
    #endif
}

#if BULGE == 1
float bulgeRadius;
float bulgeStrength;
#if BULGE_BLENDING == 1
float bulgeRadius2;
float bulgeStrength2;
float bulgeRadius3;
float bulgeStrength3;
#endif
void initBulge() {
    bulgeRadius = BULGE_BASE_RADIUS * fCenterForceBulgeRadius * fCenterForceStrengthMod;
    bulgeStrength = BULGE_BASE_STRENGTH * fCenterForceBulgeStrength * fCenterForceStrengthMod;

    #if BULGE_BLENDING == 1
        bulgeRadius2 = BULGE_BASE_RADIUS * fCenterForceBulgeRadius * fCenterForceStrengthMod2;
        bulgeStrength2 = BULGE_BASE_STRENGTH * fCenterForceBulgeStrength * fCenterForceStrengthMod2;
        bulgeRadius3 = BULGE_BASE_RADIUS * fCenterForceBulgeRadius * fCenterForceStrengthMod3;
        bulgeStrength3 = BULGE_BASE_STRENGTH * fCenterForceBulgeStrength * fCenterForceStrengthMod3;
    #endif
}
#endif

void initGlobals() {
    initAspectCoordsDenominator();
    initResolutionScale();
    initNumCellsScale();
    initCenterForce();
    #if BULGE == 1
        initBulge();
    #endif
}
/* GLOBALS END */

float calculateOrientation(vec2 left, vec2 right) {
    vec2 localX = normalize(right - left);
    return atan(localX.y, localX.x);
}

void rotateMediaUv(inout vec2 mediaUv, in uint index) {
    uint neighborsIndexStart = neighborsTexData(index*2u);
    float angle = calculateOrientation(fetchNormalizedCellCoords(neighborsTexData(neighborsIndexStart+3u)),fetchNormalizedCellCoords(neighborsTexData(neighborsIndexStart+4u)));

    // center origin
    vec2 centerUv = vec2(0.5);
    vec2 pos = mediaUv - centerUv;

    // rotate
    angle *= MEDIA_ROTATE_FACTOR;
    float cosAngle = cos(angle);
    float sinAngle = sin(angle);
    vec2 rotatedUv = vec2(
        pos.x * cosAngle - pos.y * sinAngle,
        pos.x * sinAngle + pos.y * cosAngle
    );

    // revert centered origin
    mediaUv = rotatedUv + centerUv;
}

// Assigns a random vec3 color based on the primary cell index
void randomCellColor(inout vec3 c, inout float a, in Plot plot) {
    float r = randomColorChannel(plot.indices.x);
    float g = randomColorChannel(plot.indices.x + 1u);
    float b = randomColorChannel(plot.indices.x + 2u);
    c = vec3(r, g, b);
}

vec2 getMirroredTileUV(vec2 uv, float shrinkAmount) {
    vec2 tiled = fract(uv);

    float halfShrink = shrinkAmount * 0.5;
    vec2 shrunk = tiled * (1.0 - shrinkAmount) + halfShrink;

    vec2 flipped = 1.0 - shrunk;
    vec2 shouldFlip = mod(floor(uv), 2.0);

    return mix(shrunk, flipped, shouldFlip);
}

vec2 calcMediaUv(in vec4 mediaBbox, in uint index, in float mediaBulgeFactor) {
    vec2 p = normalizedPCoords();

    #if BULGE == 1 && (MEDIA_BULGE_MODE == 0 || MEDIA_BULGE_MODE == 1)
        p = (p - centerForceNCoords) * mediaBulgeFactor + centerForceNCoords;
    #endif

    vec2 mediaUv = (p - mediaBbox.xy) / (mediaBbox.zw - mediaBbox.xy);
    mediaUv.y = 1. - mediaUv.y;

    bool rotateMedia = MEDIA_ROTATE != 0 || bMediaDistortion;
    if (rotateMedia) {
        rotateMediaUv(mediaUv, index);
    }

    #if MEDIA_BBOX_OVERFLOW_MODE == 1
        mediaUv = vec2(clamp(mediaUv.x, 0.01, 0.99), clamp(mediaUv.y, 0.01, 0.99));
    #elif MEDIA_BBOX_OVERFLOW_MODE == 2
        mediaUv = fract(mediaUv);
    #elif MEDIA_BBOX_OVERFLOW_MODE == 3
        mediaUv = getMirroredTileUV(mediaUv, 0.01);
    #endif

    return mediaUv;
}

vec4 mediaTile(uint index, out int iMediaVersion, out int layer) {
    iMediaVersion = int(mediaVersionTexData(index).x);
    int id = int(cellIdMapTexData(index));
    int numLayers;
    int mediaCols;
    int mediaRows;
    // msedge warns that dynamic indexing [] of vectors and matrices is emulated and can be slow so we unfold
    if (iMediaVersion == 0) {
        numLayers = iStdMediaVersionNumLayers.x;
        mediaCols = iStdMediaVersionNumCols.x;
        mediaRows = iStdMediaVersionNumRows.x;
    } else if (iMediaVersion == 1) {
        numLayers = iStdMediaVersionNumLayers.y;
        mediaCols = iStdMediaVersionNumCols.y;
        mediaRows = iStdMediaVersionNumRows.y;
    } else if (iMediaVersion == 2) {
        numLayers = iStdMediaVersionNumLayers.z;
        mediaCols = iStdMediaVersionNumCols.z;
        mediaRows = iStdMediaVersionNumRows.z;
    } else if (iMediaVersion == 3) {
        numLayers = iVirtMediaVersionNumLayers;
        mediaCols = iVirtMediaVersionNumCols;
        mediaRows = iVirtMediaVersionNumRows;
    }

    int mediaCapacity = mediaCols * mediaRows;
    layer = id / mediaCapacity % numLayers;
    int tileIndex = id % mediaCapacity;
    float tileRow = float(tileIndex / mediaCols);
    float tileCol = float(tileIndex % mediaCols);
    return vec4(tileCol, tileRow, float(mediaCols), float(mediaRows));
}

void mediaColor(inout vec3 c, inout float a, in Plot plot) {
    vec2 mediaUv = plot.mediaUv;
    uint index = plot.indices.x;

    #if MEDIA_BBOX_OVERFLOW_MODE == 0  // highlight bbox overflow (debug)
        if (mediaUv.x < 0.01 || mediaUv.x > 0.99 || mediaUv.y < 0.01 || mediaUv.y > 0.99) {
            c = vec3(1.,0.,0.);
            return;
        }
    #endif

    #if PRECOMPUTE_MEDIA_BOUNDS == 1 && !defined(MEDIA_BOUNDS_PASS)
        uint media = uint(cachedSite(index).w);
        int iMediaVersion = int(media & 3u);
        int layer = int(media >> 2u);
        // The last lattice row may include empty cells during startup.
        // Their previous packed ID was zero, the first tile of atlas zero.
        vec4 tile = index < uint(iNumCells)
            ? texelFetch(uMediaTileTexture, cellCachePixel(index), 0)
            : vec4(0., 0., float(iStdMediaVersionNumCols.x), float(iStdMediaVersionNumRows.x));
    #else
        int iMediaVersion, layer;
        vec4 tile = mediaTile(index, iMediaVersion, layer);
    #endif
    vec2 tileSize = 1.0 / tile.zw;
    vec2 tileOffset = tile.xy * tileSize;
    vec2 mediaTexcoord = tileOffset + mediaUv * tileSize;

    if (iMediaVersion == 0) {
        #if MEDIA_BICUBIC_FILTER == 1
            vec2 texSize = vec2(textureSize(uMediaV0Texture, 0).xy);
            vec2 tileTexSize = texSize*tileSize;
            c = bicubicFilter(uMediaV0Texture, vec3(mediaTexcoord, float(layer)), texSize).rgb;
        #else
            c = texture(uMediaV0Texture, vec3(mediaTexcoord, float(layer))).rgb;
        #endif
    } else if (iMediaVersion == 1) {
        #if MEDIA_BICUBIC_FILTER == 1
            vec2 texSize = vec2(textureSize(uMediaV1Texture, 0).xy);
            vec2 tileTexSize = texSize*tileSize;
            c = bicubicFilter(uMediaV1Texture, vec3(mediaTexcoord, float(layer)), texSize).rgb;
        #else
            c = texture(uMediaV1Texture, vec3(mediaTexcoord, float(layer))).rgb;
        #endif
    } else if (iMediaVersion == 2) {
        #if MEDIA_BICUBIC_FILTER == 1
            vec2 texSize = vec2(textureSize(uMediaV2Texture, 0).xy);
            vec2 tileTexSize = texSize*tileSize;
            c = bicubicFilter(uMediaV2Texture, vec3(mediaTexcoord, float(layer)), texSize).rgb;
        #else
            c = texture(uMediaV2Texture, vec3(mediaTexcoord, float(layer))).rgb;
        #endif
    } else if (iMediaVersion == 3) {
        #if MEDIA_BICUBIC_FILTER == 1
            vec2 texSize = vec2(textureSize(uMediaV2Texture, 0).xy);
            vec2 tileTexSize = texSize*tileSize;
            c = bicubicFilter(uMediaV3Texture, vec3(mediaTexcoord, float(layer)), texSize).rgb;
        #else
            c = texture(uMediaV3Texture, vec3(mediaTexcoord, float(layer))).rgb;
        #endif
    }

}

#if BULGE == 1
float bulgeSmoothstep(float a) {
    float x = clamp(a * a, 0., 1.);

    if (x > .5) {
        return x * x * x/(3.0*x*x-3.0*x+1.0); // IQ: cubic rational
    } else {
        return x * x * x * (x * (6. * x - 15.) + 10.); // smootherstep (wiki), also (IQ: Quintic Polynomial)
    }

//    return x * x * (3.0 - 2.0 * x); // equivalent to: return smoothstep(0.0, 1. / percent, percent);
//    return x * x * x * (x * (6. * x - 15.) + 10.); // smootherstep (wiki), also (IQ: Quintic Polynomial)
//    return x * x * x/(3.0*x*x-3.0*x+1.0); // IQ: cubic rational
//    return pow(x, 1.5) * (2.0 - x); // Custom easing with more gradual falloff
//    return 1.0 - exp(-3.0 * (1.0 - x)); // Exponential falloff for very gradual transition
//    return pow(x, 2.5); // Adjustable falloff curve - increase falloffPower for more gradual transition
}

#if BULGE_BLENDING == 1
// blend modes for combining bulges
float blendBulges(float a, float b) {
//    #if BULGE_BLEND_MODE == 0
        return smin(a, b, 0.1); // Smin
//    #elif BULGE_BLEND_MODE == 1
//        return a * b; // Multiply
//    #elif BULGE_BLEND_MODE == 2
//        return a + b - a * b; // Screen
//    #else
//        return a + b; // Additive
//    #endif
}
#endif

void applyBulge(inout vec2 p, inout float bulgeFactor) {
    if (bulgeRadius == 0. ||  bulgeStrength == 0.) return;

    vec2 d = p - centerForceCoords;
    float l = length(d);
    float edge = l / bulgeRadius;
    bulgeFactor = mix(1.0, bulgeSmoothstep(edge), bulgeStrength);

    #if BULGE_BLENDING == 1
        edge = length(p - centerForceCoords2) / bulgeRadius2;
        bulgeFactor = blendBulges(bulgeFactor, mix(1.0, bulgeSmoothstep(edge), bulgeStrength2));
        edge = length(p - centerForceCoords3) / bulgeRadius3;
        bulgeFactor = blendBulges(bulgeFactor, mix(1.0, bulgeSmoothstep(edge), bulgeStrength3));
    #endif

    #if NOISE == 1
        #if NOISE_OCTAVE == 1
            if (fNoiseOctaveMod > 0.) {
                float noise = fbm(p, iTime);
                bulgeFactor *= (1.0 + noise * 0.47 * fNoiseOctaveMod);
            }
        #endif
    #endif

    #if RIPPLE == 1
        if (fRippleMod > 0.) {
            float rippleCenterMod = l < RIPPLE_RADIUS ? (l - RIPPLE_RADIUS) * (l - RIPPLE_RADIUS) : 0.;
            float ripple = sin(RIPPLE_FREQUENCY * l - (iTime * RIPPLE_SPEED)) * RIPPLE_STRENGTH * rippleCenterMod;
            bulgeFactor *= (1.0 + ripple * (1.-RIPPLE_DECAY) * fCenterForceBulgeStrength * fCenterForceStrengthMod * fCenterForceStrengthMod * fRippleMod);
        }
    #endif

    p = (p - centerForceCoords) * bulgeFactor + centerForceCoords;
}

void applyMediaBboxBulge(inout vec4 cellCoords, inout float mediaBulgeFactor, in float bulgeFactor) {
    if (bulgeRadius == 0.) return;

    #if MEDIA_BULGE_MODE == 0
        mediaBulgeFactor = bulgeFactor;
    # else
        float edge = length(cellCoords.xy - centerForceCoords) / bulgeRadius;
        mediaBulgeFactor = mix(1.0, bulgeSmoothstep(edge), bulgeStrength);

        #if BULGE_BLENDING == 1
            edge = length(cellCoords.xy - centerForceCoords2) / bulgeRadius2;
            mediaBulgeFactor = blendBulges(mediaBulgeFactor,  mix(1.0, bulgeSmoothstep(edge), bulgeStrength2));
            edge = length(cellCoords.xy - centerForceCoords3) / bulgeRadius3;
            mediaBulgeFactor = blendBulges(mediaBulgeFactor,  mix(1.0, bulgeSmoothstep(edge), bulgeStrength3));
        #endif

        #if MEDIA_BULGE_MODE == 2
//                mediaBulgeFactor = mix(mediaBulgeFactor, bulgeFactor, 0.5);
            cellCoords.zw = (cellCoords.zw - centerForceNCoords) / mediaBulgeFactor + centerForceNCoords;
        #endif
    #endif
}
#endif

float getWeightOffsetScale() {
    return WEIGHT_OFFSET_SCALE * fWeightOffsetScaleMod * min(resolutionScale, 0.1);
}

// Both passes must match the simulation's row-major neighbor order.
bool interiorNeighbors(uint center, out uint neighbors[8]) {
    uint cols = uint(max(iLatticeCols, 1));
    uint col = center % cols;
    if (center < cols || center >= uint(iNumCells) || center + cols + 1u >= uint(iNumCells)
        || col == 0u || col + 1u == cols) return false;

    uint above = center - cols;
    uint below = center + cols;
    neighbors = uint[8](
        above - 1u, above, above + 1u,
        center - 1u, center + 1u,
        below - 1u, below, below + 1u
    );
    return true;
}

// Only the center and uncompensated size are shared across a cell.
vec4 cellMediaBounds(uint index, vec4 cellCoords) {
    vec4 mediaBbox = vec4(vec2(1.), vec2(-1.));
    vec2 midSum = vec2(0.0);
    #if WEIGHTED_DIST == 1
        float mediaWeightOffsetScale = getWeightOffsetScale() * WEIGHT_OFFSET_SCALE_MEDIA_MOD * fWeightOffsetScaleMediaMod;
        float mediaWeight = mediaWeightOffsetScale * weightTexData(index);
    #endif

    // Hardcoding eight iterations for interior cells changed midpoint rounding on AMD.
    uint neighborsLength = min(neighborsTexData(index * 2u + 1u), MAX_NEIGHBORS_LEVEL_1);
    uint neighbors[8];
    bool interior = neighborsLength == 8u && interiorNeighbors(index, neighbors);
    uint neighborsPosition = interior ? 0u : neighborsTexData(index * 2u);

    for (uint i = 0u; i < neighborsLength; i++) {
        uint neighborIndex = interior ? neighbors[i] : neighborsTexData(neighborsPosition + i);
        vec4 neighborCoords = fetchCellCoords(neighborIndex);

        float neighborMediaBulgeFactor;

        #if BULGE == 1 && MEDIA_BULGE_MODE == 2
            neighborMediaBulgeFactor = 1.;
            applyMediaBboxBulge(neighborCoords, neighborMediaBulgeFactor, 1.);
//            neighborNCoords = (neighborNCoords - centerForceNCoords) / mediaBulgeFactor + centerForceNCoords;
        #endif

        float midFactor = 0.5;
        #if WEIGHTED_DIST == 1
            float neighborMediaWeight = mediaWeightOffsetScale * weightTexData(neighborIndex);
            midFactor += (mediaWeight - neighborMediaWeight);
        #endif

//        #if BULGE == 1 && MEDIA_BULGE_MODE == 2
//            midFactor *= (mediaBulgeFactor/neighborMediaBulgeFactor);
//            midFactor = min(midFactor, 1.);
//        #endif


        vec2 mid = mix(cellCoords.zw, neighborCoords.zw, midFactor);
        midSum += mid;

        mediaBbox.xy = min(mediaBbox.xy, mid);
        mediaBbox.zw = max(mediaBbox.zw, mid);
    }

    return vec4(midSum / float(max(neighborsLength, 1u)), mediaBbox.zw - mediaBbox.xy);
}

#ifdef MEDIA_BOUNDS_PASS
void renderMediaBounds() {
    ivec2 pixel = ivec2(gl_FragCoord.xy);
    uint index = uint(pixel.y * CELL_CACHE_WIDTH + pixel.x);
    if (index >= uint(iNumCells)) {
        boundsColor = vec4(0.);
        siteColor = vec4(0.);
        tileColor = vec4(0.);
        return;
    }
    // Keep the original coordinates so distance calculations round as before.
    vec2 position = coordsTexData(index);
    int version, layer;
    tileColor = mediaTile(index, version, layer);
    uint media = (uint(layer) << 2u) | uint(version);
    siteColor = vec4(position, weightTexData(index), float(media));
    vec4 coords = cellCoordsFromRaw(rawCoords(position));
    #if BULGE == 1 && MEDIA_BULGE_MODE == 2
        float factor = 1.;
        applyMediaBboxBulge(coords, factor, 1.);
    #endif
    boundsColor = cellMediaBounds(index, coords);
}
#else
vec4 calcMediaBbox(in uint index, in vec4 cellCoords, in float bulgeFactor, inout float mediaBulgeFactor, in float edgeBorder) {
    #if BULGE == 1
        applyMediaBboxBulge(cellCoords, mediaBulgeFactor, bulgeFactor);
    #endif
    #if PRECOMPUTE_MEDIA_BOUNDS == 1
        vec4 bounds = texelFetch(uMediaBoundsTexture, cellCachePixel(index), 0);
    #else
        vec4 bounds = cellMediaBounds(index, cellCoords);
    #endif
    vec2 avgCenter = bounds.xy;
    float bbX = bounds.z;
    float bbY = bounds.w;

    #if MEDIA_BBOX_EDGE_BORDER_COMPENSATION == 1
    bbX -= edgeBorder;
    bbY -= edgeBorder;
    #endif

    vec2 offset = vec2(0.5 * fMediaBboxScale);
    bool lockedAspect = MEDIA_LOCKED_ASPECT == 1 && !bMediaDistortion;
    if (lockedAspect) {
        float bbMax = max(bbX, bbY / MEDIA_ASPECT);
        float aspect = iResolution.x / iResolution.y;
        if (aspect > 1.) {
            offset *= vec2(bbMax / aspect, bbMax * MEDIA_ASPECT);
        } else {
            offset *= vec2(bbMax, (bbMax * MEDIA_ASPECT) * aspect);
        }
    } else {
        offset *= vec2(bbX, bbY);
    }

    //    offset *= mediaBulgeFactor;

    vec4 mediaBbox;
    mediaBbox.xy = avgCenter - offset;
    mediaBbox.zw = avgCenter + offset;

    return mediaBbox;
}

vec3 fetchCellSite(uint index) {
    #if PRECOMPUTE_MEDIA_BOUNDS == 1
        vec3 site = cachedSite(index).xyz;
        return vec3(aspectCoords(rawCoords(site.xy)), site.z);
    #else
        return vec3(fetchAspectCellCoords(index), weightTexData(index));
    #endif
}

void processNeighborEdge(in uint neighborIndex, in vec2 cellCoords, in vec2 p, inout vec2 edge, in float weight, in float weightOffset, in float weightOffsetScale, in float borderRoundness, in float bulgeFactor) {
    uint siteIndex = neighborIndex;
    #if PRECOMPUTE_MEDIA_BOUNDS == 1
        // The first frames can have fewer candidates than edge slots.
        if (indexIsUndefined(siteIndex)) siteIndex = uint(EMPTY_SITE_INDEX);
    #endif
    vec3 neighbor = fetchCellSite(siteIndex);
    vec2 neighborCellCoords = neighbor.xy;

    #if WEIGHTED_DIST == 1 || X_DIST_SCALING == 1

        float closeWeight = 0.;
        float closeWeightOffset;
        #if WEIGHTED_DIST == 1
            closeWeight = neighbor.z;
            closeWeightOffset = weightOffsetScale * closeWeight;
        #endif

        vec2 cellOffset = cellCoords - p;
        vec2 neighborCellOffset = neighborCellCoords - p;
        vec2 cellOffsetsDifference = neighborCellOffset - cellOffset;

        #if X_DIST_SCALING == 1
            float scaleX = getXDistScale(max(closeWeight, weight));
            cellOffset.x *= scaleX;
            neighborCellOffset.x *= scaleX;
            cellOffsetsDifference.x *= scaleX;
        #endif

        float baseDist = dot2(cellOffsetsDifference);
        float distFactor = 0.5;

        #if WEIGHTED_DIST == 1
            float d = baseDist;
            d -= (closeWeightOffset - weightOffset);
            distFactor = d / (2. * baseDist);
        #endif

        // essentially the same as simplified variant below, just deconstructed to allow for dist metric tweaking
        #ifdef DIST_METRIC
            // todo
            float len = (dist(p, neighborCellCoords, closeWeight, closeWeightOffset)-dist(p, cellCoords, weight, weightOffset))/pow(dist(cellCoords, neighborCellCoords, weight, weightOffset),distFactor);
            #if X_DIST_SCALING == 1 && X_DIST_SCALING_EDGE_ASPECT_CORRECTION == 1
                vec2 direction = cellOffsetsDifference * inversesqrt(baseDist);
                len *= mix(1.0, 1.0 / scaleX, abs(direction.x)); // post-process the len based on direction angle
            #endif
        #else
            vec2 offset = mix(cellOffset, neighborCellOffset, distFactor);
            vec2 direction = cellOffsetsDifference * inversesqrt(baseDist);
            float len = dot(direction, offset);

            #if X_DIST_SCALING == 1 && X_DIST_SCALING_EDGE_ASPECT_CORRECTION == 1
                //len *= length(direction * vec2(1.0 / scaleX, 1.0)) / length(direction); // scale based on direction components - more accurate, more expensive
                len *= mix(1.0, 1.0 / scaleX, abs(direction.x)); // post-process the len based on direction angle
            #endif
        #endif
    #else
        // simplified variant without weights and x-component dist scaling
        #ifdef DIST_METRIC
            float len = edgeLen(p, neighborCellCoords, cellCoords);
        #else
            vec2 offset = p - (neighborCellCoords + cellCoords) * 0.5;
            vec2 direction = normalize(cellCoords - neighborCellCoords);
            float len = dot(direction, offset);
        #endif
    #endif

    #if EDGE_SMIN_SCALING == 1
        borderRoundness *= len *.5 + .5;
    #endif

    edge.x = cSmin(edge.x, len, borderRoundness);
    edge.y = min(edge.y, len);
}

void calcEdge(in uvec4 indices, in uvec4 indices2, in vec2 cellCoords, in vec2 p, inout vec2 edge, in float weight, in float weightOffset, in float weightOffsetScale, in float borderRoundness, in float bulgeFactor) {

    processNeighborEdge(indices.y, cellCoords, p, edge, weight, weightOffset, weightOffsetScale, borderRoundness, bulgeFactor);
    processNeighborEdge(indices.z, cellCoords, p, edge, weight, weightOffset, weightOffsetScale, borderRoundness, bulgeFactor);
    processNeighborEdge(indices.w, cellCoords, p, edge, weight, weightOffset, weightOffsetScale, borderRoundness, bulgeFactor);

    #if DOUBLE_INDEX_POOL == 1 && DOUBLE_INDEX_POOL_EDGES == 1
        processNeighborEdge(indices2.x, cellCoords, p, edge, weight, weightOffset, weightOffsetScale, borderRoundness, bulgeFactor);
        processNeighborEdge(indices2.y, cellCoords, p, edge, weight, weightOffset, weightOffsetScale, borderRoundness, bulgeFactor);
        processNeighborEdge(indices2.z, cellCoords, p, edge, weight, weightOffset, weightOffsetScale, borderRoundness, bulgeFactor);
        processNeighborEdge(indices2.w, cellCoords, p, edge, weight, weightOffset, weightOffsetScale, borderRoundness, bulgeFactor);
    #endif

    #if EDGE_SMIN_SCALING == 1 && EDGE_SMIN_SCALING_COMPENSATION == 1
        // compensation for smoothing scaling side-effect?
        edge.x *= .5 + borderRoundness;
    #endif

    // edge.x = sabs(edge.x, .0001); // smooth abs for extra smoothness?
    edge = max(vec2(edge.x, edge.y), 0.);
}

// The candidate fits in the last slot. Shift only the entries it beats,
// preserving the order of candidates at equal distances.
void insertCandidate(inout vec4 distances, inout uvec4 indices, float d, uint index) {
    bvec3 closer = lessThan(vec3(d), distances.xyz);
    distances = vec4(min(d, distances.x), clamp(vec3(d), distances.xyz, distances.yzw));
    indices = uvec4(
        closer.x ? index : indices.x,
        closer.x ? indices.x : (closer.y ? index : indices.y),
        closer.y ? indices.y : (closer.z ? index : indices.z),
        closer.z ? indices.z : index
    );
}

float candidateDistance(uint index, vec2 p, float weightOffsetScale, float prevMaxWeight) {
    vec3 site = fetchCellSite(index);
    float weight;
    float weightOffset;

    #if WEIGHTED_DIST == 1
        weight = site.z;
        weightOffset = weightOffsetScale * weight;
        weight = weight > 0. ? weight : prevMaxWeight;
    #endif

    return dist(p, site.xy, weight, weightOffset);
}

void sortClosest(
    inout vec4 distances,
    inout vec4 distances2,
    inout uvec4 indices,
    inout uvec4 indices2,
    uint index,
    vec2 p,
    float weightOffsetScale,
    float prevMaxWeight
) {
    if (indexIsUndefined(index) || any(equal(indices, uvec4(index)))) return;

    float d = candidateDistance(index, p, weightOffsetScale, prevMaxWeight);
    if (d < distances.w) {
        insertCandidate(distances, indices, d, index);
    }
    #if DOUBLE_INDEX_POOL == 1
    // The first pool’s cutoff only decreases, so a repeat from the second pool
    // cannot enter the first. The strict distance test also excludes slot w.
    else if (d < distances2.w && !any(equal(indices2.xyz, uvec3(index)))) {
        insertCandidate(distances2, indices2, d, index);
    }
    #endif
}

uvec4 fetchIndices(vec2 position) {
    return floatBitsToUint(texelFetch(uVoroIndexBufferTexture, ivec2(position), 0)) - 1u;
}

uvec4 fetchIndices2(vec2 position) {
    return floatBitsToUint(texelFetch(uVoroIndexBuffer2Texture, ivec2(position), 0)) - 1u;
}

void fetchAndSortIndices( inout vec4 distances, inout vec4 distances2, inout uvec4 prevIndices, inout uvec4 prevIndices2, in vec2 samplePoint, in vec2 p, in float weightOffsetScale, in float prevMaxWeight ) {
    uvec4 indices = fetchIndices(samplePoint);
    sortClosest(distances, distances2, prevIndices, prevIndices2, indices.x, p, weightOffsetScale, prevMaxWeight);
    sortClosest(distances, distances2, prevIndices, prevIndices2, indices.y, p, weightOffsetScale, prevMaxWeight);
    sortClosest(distances, distances2, prevIndices, prevIndices2, indices.z, p, weightOffsetScale, prevMaxWeight);
    sortClosest(distances, distances2, prevIndices, prevIndices2, indices.w, p, weightOffsetScale, prevMaxWeight);

    #if DOUBLE_INDEX_POOL == 1 && DOUBLE_INDEX_POOL_BUFFER == 1
        uvec4 indices2 = fetchIndices2(samplePoint);
        sortClosest(distances, distances2, prevIndices, prevIndices2, indices2.x, p, weightOffsetScale, prevMaxWeight);
        sortClosest(distances, distances2, prevIndices, prevIndices2, indices2.y, p, weightOffsetScale, prevMaxWeight);
        sortClosest(distances, distances2, prevIndices, prevIndices2, indices2.z, p, weightOffsetScale, prevMaxWeight);
        sortClosest(distances, distances2, prevIndices, prevIndices2, indices2.w, p, weightOffsetScale, prevMaxWeight);
    #endif
}

Plot init(vec2 p) {
    uvec4 indices = uvec4(uint(-1));

    uint row = uint(round((1.-vUv.y) * float(iLatticeRows)));
    uint col = uint(round(vUv.x * float(iLatticeCols)));

    indices.x = row * uint(iLatticeCols) + col;
    if (int(indices.x) > iNumCells) {
        indices.x = (row-1u) * uint(iLatticeCols) + col;
    }

    return Plot(indices, uvec4(uint(-1)), vec2(0.), 0., vec2(0.), 0., 0., 1., 1., false);
}

void calcIndices(inout uvec4 indices, inout uvec4 indices2, out uvec2 scaleNeighbors, in vec2 p, in uvec4 prevIndices, in float weightOffsetScale, in float prevMaxWeight, in float bulgeFactor) {

    vec4 distances = vec4(FLOAT_INF);
    vec4 distances2 = vec4(FLOAT_INF);

    // plot() has already checked that the first slot is populated.
    indices.x = prevIndices.x;
    distances.x = candidateDistance(prevIndices.x, p, weightOffsetScale, prevMaxWeight);

    // pixel search
    if (PIXEL_SEARCH == 1 && fPixelSearchRadiusMod > 0.) {
        vec2 fragCoord = gl_FragCoord.xy;
        vec2 rad = vec2(PIXEL_SEARCH_RADIUS * numCellsScale * (resolutionScale/1.208) * fPixelSearchRadiusMod);
        #if BULGE == 1
            if (bulgeFactor < 1.) {
                rad *= max((1.-bulgeFactor), 0.45); // todo it helps? but needs further tweaking
            }
        #endif
        #if PIXEL_SEARCH_RANDOM_DIR == 1
            uint seed = uint(fragCoord.x) + uint(fragCoord.y);
            rad *= randomDir(seed);
        #endif

        // This pixel's previous winners are distinct and fit in the first pool.
        for (int i = 1; i < 4; i++) {
            uint index = prevIndices[i];
            float d = indexIsUndefined(index) ? FLOAT_INF : candidateDistance(index, p, weightOffsetScale, prevMaxWeight);
            insertCandidate(distances, indices, d, index);
        }
        #if DOUBLE_INDEX_POOL == 1 && DOUBLE_INDEX_POOL_BUFFER == 1
            uvec4 second = fetchIndices2(fragCoord);
            for (int i = 0; i < 4; i++) {
                sortClosest(distances, distances2, indices, indices2, second[i], p, weightOffsetScale, prevMaxWeight);
            }
        #endif
        fetchAndSortIndices(distances, distances2, indices, indices2, fragCoord + vec2( 1., 0.) * rad, p, weightOffsetScale, prevMaxWeight);
        fetchAndSortIndices(distances, distances2, indices, indices2, fragCoord + vec2( 0., 1.) * rad, p, weightOffsetScale, prevMaxWeight);
        fetchAndSortIndices(distances, distances2, indices, indices2, fragCoord + vec2(-1., 0.) * rad, p, weightOffsetScale, prevMaxWeight);
        fetchAndSortIndices(distances, distances2, indices, indices2, fragCoord + vec2( 0.,-1.) * rad, p, weightOffsetScale, prevMaxWeight);

        #if PIXEL_SEARCH_FULL_RANDOM == 1
            rngSeed = murmur3(uint(fragCoord.x)) ^ murmur3(floatBitsToUint(fragCoord.y)) ^ murmur3(floatBitsToUint(iTime));
            for (int i = 0; i < 16; i++) {
                sortClosest(distances, distances2, indices, indices2, wrap1d(nextUint()), p, weightOffsetScale, prevMaxWeight);
            }
        #endif
    }

    // neighbors search
    uint maxNeighborIterations = MAX_NEIGHBORS_LEVEL_1;
    #if DYNAMIC_MAX_NEIGHBORS == 1
        if (iForcedMaxNeighborLevel == 2) {
            maxNeighborIterations = MAX_NEIGHBORS_LEVEL_2;
        } else if (iForcedMaxNeighborLevel == 3) {
            maxNeighborIterations = MAX_NEIGHBORS_LEVEL_3;
        }
    #endif
    // The first ring of an interior lattice cell is in row-major order.
    // Keep the original center even if sorting finds a closer cell.
    uint center = indices.x;
    uint neighbors[8];
    if (maxNeighborIterations == 8u && interiorNeighbors(center, neighbors)) {
        scaleNeighbors = uvec2(center - 1u, center + 1u);
        for (int i = 0; i < 8; i++) {
            sortClosest(distances, distances2, indices, indices2, neighbors[i], p, weightOffsetScale, prevMaxWeight);
        }
        return;
    }

    // Border cells and wider searches use the simulation’s variable-length lists.
    uint neighborsPosition = neighborsTexData(center * 2u);
    uint neighborsLength = neighborsTexData(center * 2u + 1u);
    scaleNeighbors = uvec2(neighborsTexData(neighborsPosition + 3u), neighborsTexData(neighborsPosition + 4u));
    for (uint i = 0u; i < min(neighborsLength, maxNeighborIterations); i++) {
        sortClosest(distances, distances2, indices, indices2, neighborsTexData(neighborsPosition+i), p, weightOffsetScale, prevMaxWeight);
    }
}

Plot plot() {

    vec2 p = pCoords();

    vec2 fragCoord = gl_FragCoord.xy;
    uvec4 prevIndices = fetchIndices(fragCoord);
    if (indexIsUndefined(prevIndices.x)) return init(p);

    bool debugFlag = false;

    float bulgeFactor = 1.;
    float mediaBulgeFactor = 1.;
    #if BULGE == 1
        applyBulge(p, bulgeFactor);
    #endif

    float prevMaxWeight;
    float weightOffsetScale = 1.;

    #if WEIGHTED_DIST == 1
        weightOffsetScale = getWeightOffsetScale();
        prevMaxWeight = max(weightTexData(prevIndices.x), weightTexData(prevIndices.y));
    #endif

    // closest cell index
    uvec4 indices = uvec4(-1);
    uvec4 indices2 = uvec4(-1);
    uvec2 scaleNeighbors;
    calcIndices(indices, indices2, scaleNeighbors, p, prevIndices, weightOffsetScale, prevMaxWeight, bulgeFactor);

    // update closest
    uint index = indices.x;
    vec4 cellCoords = fetchCellCoords(index);

    float cellScale = 0.1;
    float borderThicknessScale = 0.1;
    float borderSmoothnessScale = 1.;
    float borderRoundnessScale = 0.1;
    #if EDGE_CELL_SCALING == 1 && (MEDIA_ENABLED == 0 || EDGE_CELL_SCALING_MODE != 1)
        // this only works well for vertically elongated cells
        float neighborXAvgOffset = (abs(cellCoords.x - fetchAspectCellCoords(scaleNeighbors.x).x) + abs(cellCoords.x - fetchAspectCellCoords(scaleNeighbors.y).x)) * 0.5;
        cellScale = neighborXAvgOffset / 2.;
        #if EDGE_CELL_SCALING_BORDER_THICKNESS == 1
            borderThicknessScale = cellScale;
        #endif
        #if EDGE_CELL_SCALING_BORDER_SMOOTHNESS == 1
            borderSmoothnessScale = cellScale * 10.;
        #endif
        #if EDGE_CELL_SCALING_BORDER_ROUNDNESS == 1
            borderRoundnessScale = cellScale;
        #endif
    #endif

    float borderThickness = fBorderThicknessMod * EDGE_BORDER_THICKNESS_BASE * borderThicknessScale * resolutionScale * (numCellsScale * 0.5 + 0.5);
//    #if defined(EDGE_BORDER_THICKNESS_MIN) && defined(EDGE_BORDER_THICKNESS_MAX)
//        borderThickness = clamp(borderThickness, EDGE_BORDER_THICKNESS_MIN * resolutionScale * numCellsScale, EDGE_BORDER_THICKNESS_MAX * resolutionScale * numCellsScale);
//    #endif

    float borderSmoothness = fBorderSmoothnessMod * EDGE_BORDER_SMOOTHNESS_BASE * borderSmoothnessScale / (numCellsScale * 0.125 + 0.875);
//    #if defined(EDGE_BORDER_SMOOTHNESS_MIN) && defined(EDGE_BORDER_SMOOTHNESS_MAX)
//        borderSmoothness = clamp(borderSmoothness, EDGE_BORDER_SMOOTHNESS_MIN * resolutionScale * numCellsScale, EDGE_BORDER_SMOOTHNESS_MAX * resolutionScale * numCellsScale);
//    #endif

    float edgeStepStart = (1. - borderSmoothness) * borderThickness;
    float edgeStepEnd = borderThickness;

    float borderRoundness = EDGE_BORDER_ROUNDNESS_BASE * cheapSqrt(borderRoundnessScale) * fBorderRoundnessMod * resolutionScale;
//    #if defined(EDGE_BORDER_ROUNDNESS_MIN) && defined(EDGE_BORDER_ROUNDNESS_MAX)
//        borderRoundness = clamp(borderRoundness, EDGE_BORDER_ROUNDNESS_MIN * fBorderRoundnessMod * resolutionScale, EDGE_BORDER_ROUNDNESS_MAX * fBorderRoundnessMod * resolutionScale);
//    #endif

    vec2 mediaUv;
    #if MEDIA_ENABLED == 1
        vec4 mediaBbox = calcMediaBbox(index, cellCoords, bulgeFactor, mediaBulgeFactor, edgeStepStart*2.);
        mediaUv = calcMediaUv(mediaBbox, index, mediaBulgeFactor);
    #endif

    float weight;
    float weightOffset;
    #if WEIGHTED_DIST == 1 || POST_UNWEIGHTED_EFFECT == 1
        #if PRECOMPUTE_MEDIA_BOUNDS == 1
            weight = cachedSite(index).z;
        #else
            weight = weightTexData(index);
        #endif
        weightOffset = weightOffsetScale * weight;
    #endif

    vec2 edge = vec2(0.1);
    calcEdge(indices, indices2, cellCoords.xy, p, edge, weight, weightOffset, weightOffsetScale, borderRoundness, bulgeFactor);
    float edgeStep = smoothstep(edgeStepStart, edgeStepEnd, edge.x);

    return Plot(indices, indices2, edge, edgeStep, mediaUv, cellScale, weight, bulgeFactor, mediaBulgeFactor, debugFlag);
}

#if EDGES_VISIBLE == 1
void edgesColor(inout vec3 c, inout float a, in Plot plot) {
    if (!bDrawEdges) return;

    #if TRANSPARENCY == 1
        a = mix(1., 0., plot.edgeStep);
    #else
        c = mix(fBaseColor, c, plot.edgeStep);
    #endif
}
#endif

void postEffectsColor(inout vec3 c, inout float a, in Plot plot) {
    #if MEDIA_GRAYSCALE != 0
        c = toGrayscale(c, float(MEDIA_GRAYSCALE) / 100.);
    #endif

    #if POST_UNWEIGHTED_EFFECT == 1
        if (fUnweightedEffectMod > 0.) {
            float mod = fUnweightedEffectMod * (1. - plot.weight);
            c = mix(c, fBaseColor, (1. - POST_UNWEIGHTED_MOD_OPACITY) * mod);
            c = toGrayscale(c, POST_UNWEIGHTED_MOD_GRAYSCALE * mod);
        }
    #endif
}

void colorOutput(in vec3 c, in float a, in Plot plot) {
    voroIndexBufferColor = uintBitsToFloat(plot.indices + 1u);
    #if DOUBLE_INDEX_POOL == 1 && DOUBLE_INDEX_POOL_BUFFER == 1
        voroIndexBuffer2Color = uintBitsToFloat(plot.indices2 + 1u);
    #endif
    outputColor = vec4(c, a);
    if (bVoroEdgeBufferOutput) {
        #ifdef VORO_EDGE_BUFFER_COLOR
            VORO_EDGE_BUFFER_COLOR;
        #else
            voroEdgeBufferColor.rgb = vec3(plot.edge, plot.cellScale);
        #endif
    }
}

void renderScene() {
    Plot plot = plot();

    vec3 c;
    float a = 1.;
    #if MEDIA_ENABLED == 1 && MEDIA_HIDDEN == 0
        mediaColor(c, a, plot);
        postEffectsColor(c, a, plot);
    #else
        randomCellColor(c, a, plot);
    #endif
    #if EDGES_VISIBLE == 1
        edgesColor(c, a, plot);
    #endif
    colorOutput(c, a, plot);
}
#endif

void main() {
    initGlobals();
    #ifdef MEDIA_BOUNDS_PASS
        renderMediaBounds();
    #else
        renderScene();
    #endif
}
