import { clamp, dist, evalCubicBezier, getObjectBBox } from './math.js';
import {
  closestPointOnSegmentWorld,
  evalSegmentTangent,
  findSegmentIntersectionsWorld,
  localToWorld,
  SpatialNodeIndex,
} from './nodeEngine.js';
import { getSubpaths, shapeToAnchors } from './pathParser.js';

/**
 * Geometric Proximity Neural Network (MLP)
 * Architecture: 18 geometric/topological features -> 32 (GELU) -> 20 (SiLU) -> 5 proximity outputs.
 * Total synaptic parameters: 1,373 (Float32Array).
 *
 * Evaluates real-time spatial relationships between objects, segments, Bezier curves,
 * vertices, endpoints, handles, midpoints, and centers:
 *   [0] affinityScore      — overall neural proximity affinity [0..1]
 *   [1] magneticPull       — adaptive magnetic snap weighting [0.4..1.45]
 *   [2] alignmentUrgency   — axial / tangent alignment likelihood [0..1]
 *   [3] collisionProximity — near-contact / overlap intensity [0..1]
 *   [4] guidePriority      — confidence for live visual proximity indicator [0..1]
 */
export const PROXIMITY_NN_INFO = Object.freeze({
  architecture: '18 → 32 (GELU) → 20 (SiLU) → 5',
  inputSize: 18,
  hidden1: 32,
  hidden2: 20,
  outputSize: 5,
  paramCount: 1373,
});

const IN = 18;
const H1 = 32;
const H2 = 20;
const OUT = 5;

const W1 = new Float32Array([
  -0.00961,-0.14033,0.1684,-0.07228,-0.03646,0.04696,0.02025,-0.39574,0.29565,-0.27525,0.0909,-0.24395,-0.12317,-0.01622,0.3962,0.27921,0.1498,-0.03187,
  0.51331,-0.53029,-0.22047,-0.37774,-0.09986,0.67201,0.33731,0.32421,0.19647,-0.17136,-0.09901,-0.20685,-0.13359,0.03094,-0.06219,-0.20031,0.18035,-0.04455,
  0.10803,-0.33167,0.24363,-0.47816,0.12422,0.2321,-0.1801,0.12744,-0.33388,0.25981,0.00319,0.2371,0.07825,0.0327,0.10619,-0.1021,-0.38614,-0.09821,
  0.4293,-0.28644,0.21047,0.27973,0.16316,0.44962,-0.05355,-0.20269,0.16656,-0.20641,-0.13796,0.0789,0.20407,-0.16771,-0.19826,0.31104,0.06408,-0.09337,
  -0.12189,0.37122,0.02455,-0.36449,0.22535,-0.09641,-0.15174,-0.0683,0.22017,-0.28843,0.0801,0.11859,-0.08028,0.21775,0.06748,0.08129,0.05562,0.1498,
  -0.37024,-0.33377,-0.0639,0.09915,0.32283,-0.17157,-0.15501,0.44783,0.29428,0.34199,-0.1821,0.02079,-0.0217,-0.01699,-0.12354,0.37401,-0.20628,-0.07895,
  0.1342,-0.06835,-0.02305,-0.06804,-0.0409,-0.31448,0.39428,-0.28487,0.13948,-0.28022,0.27089,0.14234,-0.13494,0.06764,-0.13719,-0.10832,0.05736,0.22551,
  -0.09322,-0.24243,-0.1836,-0.00691,-0.09102,0.06347,-0.33753,0.3075,-0.00996,0.27663,-0.2851,-0.07713,-0.28932,-0.12231,0.20991,-0.22997,0.06368,0.14917,
  -0.2251,0.31221,-0.18631,0.17986,-0.00859,-0.20241,0.20119,-0.29155,0.12051,0.00551,-0.34867,0.03371,0.26273,0.19992,0.34718,0.06484,-0.27501,0.07117,
  -0.09292,-0.03422,-0.09762,-0.04888,-0.05066,-0.13259,0.06548,0.08131,0.28329,0.0045,-0.0419,0.07431,0.07245,-0.08475,-0.18806,-0.13977,-0.14129,-0.08514,
  0.32669,-0.01049,0.1956,0.44053,0.39967,0.07744,-0.29791,-0.00065,-0.21065,0.25566,0.12284,-0.27878,0.00008,-0.31601,0.1778,0.06448,0.29248,0.07204,
  -0.12362,0.01813,0.09553,-0.0449,0.14617,0.30345,-0.35686,0.2377,-0.25048,-0.04875,0.40997,-0.33161,-0.22564,-0.20686,-0.31092,-0.18463,0.16179,0.1878,
  -0.33037,0.73475,-0.1256,-0.38538,0.06939,-0.2634,0.29728,0.284,-0.00837,-0.07369,0.00885,-0.29227,0.10756,0.07092,0.12793,-0.1374,0.25105,0.15611,
  -0.23804,0.22805,0.3289,0.00003,-0.41897,0.25758,0.52742,-0.13422,0.23368,-0.01526,-0.33427,-0.20516,-0.15368,-0.05435,-0.07379,0.28049,-0.06397,0.11741,
  -0.04201,0.13592,-0.11679,-0.38212,-0.14661,-0.12908,0.38325,0.09096,0.20914,-0.24301,0.00212,-0.21798,-0.31373,-0.20978,0.0492,-0.10052,0.05986,-0.00058,
  0.25825,0.37685,-0.10104,-0.01008,0.0644,0.07614,0.00704,0.03891,-0.10427,0.08233,-0.07288,0.15859,0.12173,-0.16746,-0.08512,0.12972,0.07087,-0.08018,
  -0.28635,-0.01552,0.03002,0.24593,-0.09594,-0.1056,-0.39844,-0.15054,-0.10349,-0.26004,0.19895,-0.16394,0.22775,-0.35874,-0.20073,0.06816,0.17249,-0.37827,
  0.3188,0.28684,-0.07505,0.02434,-0.31386,0.50387,0.0117,-0.25519,-0.00951,-0.25507,-0.03917,0.03845,0.09591,0.0023,0.11841,-0.04012,0.15597,-0.0074,
  -0.10118,-0.34463,-0.09357,-0.2134,-0.07882,-0.01095,-0.26237,-0.27209,0.02609,0.18887,0.03746,0.01486,0.26249,-0.05343,0.26507,-0.01631,-0.02027,0.22692,
  0.04884,0.08867,0.01119,-0.18765,-0.02741,-0.08865,-0.01385,0.22976,0.09575,-0.19084,-0.09821,-0.25817,0.01137,-0.06919,-0.13846,0.41846,-0.1257,0.09466,
  -0.03587,-0.01736,-0.16706,-0.0948,0.21061,0.15151,-0.2788,-0.2293,-0.22348,-0.14074,-0.33504,0.11509,0.04558,0.3524,0.0603,0.05277,-0.12079,0.05081,
  -0.06413,0.49392,0.12699,-0.43181,-0.2999,0.52707,0.13175,0.46669,0.36128,0.32592,0.10182,0.2491,-0.03282,-0.02614,0.24373,0.11785,-0.09061,-0.07021,
  0.06689,0.0471,-0.10704,0.07954,-0.17653,-0.31005,-0.18754,-0.22774,0.21124,-0.07319,0.22085,-0.01244,0.14133,0.15089,-0.0267,-0.01277,0.15431,-0.30715,
  -0.09742,0.04896,0.16541,0.26447,0.10079,0.10575,-0.05498,0.00322,0.1018,-0.10828,-0.1351,0.38268,-0.25597,0.16874,0.33714,-0.09906,0.01117,-0.13354,
  0.24683,-0.12126,-0.08942,0.23245,-0.57679,0.14949,0.06569,0.2865,-0.01939,0.23052,0.15667,-0.01715,-0.09852,-0.21883,-0.21954,0.12461,0.07858,0.10552,
  -0.12951,-0.17893,-0.32575,0.08076,-0.21047,0.15342,-0.01078,0.14888,0.18413,-0.4152,0.13774,-0.05515,-0.13748,-0.15587,-0.05348,-0.35548,-0.18349,-0.46085,
  -0.1016,0.02892,0.14623,-0.27401,0.09325,-0.13165,0.15115,-0.16024,-0.41699,-0.24881,0.07491,-0.18265,0.17903,0.31275,0.07291,0.08741,0.40097,-0.01206,
  0.12382,-0.18068,-0.43361,-0.29393,0.10494,0.34195,-0.06866,-0.15146,0.0322,0.12522,-0.09386,0.04413,-0.00833,0.20733,0.10714,-0.1284,0.41723,0.25566,
  0.26397,0.1656,-0.10599,0.34582,0.37037,-0.20128,0.01046,-0.07727,-0.31755,0.13029,0.04673,-0.01232,-0.0273,-0.08365,-0.01722,0.0914,0.26252,0.2692,
  0.05309,-0.1931,0.19928,0.14528,-0.08932,0.06519,-0.28269,-0.20655,0.0267,0.34015,0.05868,0.12211,0.07285,-0.02224,-0.15115,-0.31352,0.28164,0.01152,
  -0.25535,-0.13118,0.39684,-0.16042,-0.10323,-0.14773,-0.07659,-0.3327,0.02092,0.09706,-0.29169,-0.11764,0.22675,-0.31481,-0.32823,-0.11104,0.09434,0.11173,
  0.0865,0.14818,0.09637,0.15269,0.48009,0.31295,0.22269,0.2133,0.1036,-0.34863,-0.07458,0.22666,0.05327,0.26109,0.21416,-0.10164,0.20104,-0.06541
]);

const b1 = new Float32Array([
  0.01158,-0.04762,0.01206,0.1329,0.01849,0.0243,0.00178,0.01066,0.03493,-0.02818,0.02341,-0.0378,0.13368,0.07297,-0.02345,0.03604,-0.01729,0.07532,
  -0.01073,0.01307,0.01474,0.17213,-0.00834,0.05152,-0.06598,-0.02335,0.01553,0.02078,0.03565,-0.00366,0.01188,0.03638
]);

const W2 = new Float32Array([
  0.01573,-0.08927,-0.07731,-0.00745,0.06016,0.00608,0.10224,0.04299,-0.00879,0.16181,-0.02116,-0.01264,0.2052,-0.14382,-0.14785,0.22189,0.15752,-0.00765,
  -0.06365,0.0294,0.15486,-0.03248,-0.20866,0.05294,-0.33437,-0.22821,0.03493,-0.06956,-0.12374,0.17095,0.08353,0.2375,-0.11578,-0.01899,-0.09258,0.02696,
  0.14426,0.20838,0.04667,-0.35955,-0.16337,-0.19445,-0.10451,-0.04611,-0.25595,0.13989,-0.18712,-0.10621,0.18323,-0.16669,-0.18362,0.11998,-0.01555,-0.16313,
  -0.15323,0.03161,0.00613,-0.1856,-0.21115,-0.04319,0.08495,-0.03823,0.251,0.0488,0.13121,-0.41431,-0.09324,0.17362,0.1474,0.01711,-0.25462,-0.27367,
  -0.17307,0.037,0.18676,0.09776,-0.08447,-0.26354,-0.01896,0.07962,-0.12006,0.12088,0.14271,-0.08259,-0.19764,-0.14695,-0.07728,0.22487,-0.28801,-0.11141,
  0.08838,0.11356,0.25133,0.00894,-0.03673,0.20492,0.1271,0.27489,0.33206,0.14041,0.063,0.21754,0.19207,0.0203,0.04781,0.0119,-0.04145,-0.16487,
  -0.03947,-0.17665,-0.15238,0.12003,-0.31228,0.24631,0.07461,-0.10017,-0.10204,0.11041,0.15188,-0.042,0.21435,-0.2593,0.06606,-0.08143,-0.08011,0.0782,
  -0.13094,0.11233,-0.32054,-0.06793,0.32825,-0.11889,0.04196,-0.17228,0.16328,-0.08789,0.03272,0.14677,0.01807,0.23116,0.3324,0.05846,-0.08181,0.18824,
  0.0027,0.20168,0.2483,-0.00887,-0.20134,0.05944,-0.04817,-0.03178,-0.08022,-0.18963,0.0315,0.05198,0.04921,-0.15703,0.10373,0.03955,-0.12988,-0.07067,
  0.15608,-0.21754,0.05036,0.04393,0.30111,-0.06504,0.03889,-0.02798,0.19543,-0.01347,0.0368,-0.02765,0.24109,0.17157,-0.01133,0.08257,0.04468,0.17814,
  -0.00958,0.01938,0.00265,0.15246,-0.06492,-0.1526,0.09253,-0.06673,-0.20144,-0.04559,0.12453,-0.1701,-0.36129,0.01291,0.06098,0.04218,0.06172,0.00535,
  -0.08371,-0.33663,0.15903,-0.18099,-0.00875,0.05991,-0.00047,0.33497,-0.15694,-0.0024,-0.0551,-0.08877,-0.07807,0.01595,-0.16457,0.13266,-0.11898,0.03735,
  0.007,-0.02573,0.02614,0.02977,0.04772,-0.02693,-0.02827,-0.23875,0.05924,-0.23344,0.05303,0.09806,-0.11893,-0.09142,-0.15156,-0.11693,0.07153,-0.14942,
  -0.08798,0.10155,-0.00412,-0.15204,0.0722,0.16829,-0.04859,-0.08766,-0.2031,-0.11162,0.04689,-0.24893,0.25743,-0.02589,-0.07295,-0.04131,-0.14575,0.19374,
  -0.29657,-0.02037,-0.00499,0.04887,-0.11776,-0.16539,-0.13566,-0.31237,0.23712,0.07886,0.00834,-0.34229,0.26909,0.35958,-0.06453,0.06341,0.43054,0.03836,
  -0.08073,-0.17233,0.09693,0.30205,-0.21721,0.20929,-0.1968,0.58215,0.0119,-0.20663,0.12414,0.19056,-0.04757,-0.16815,0.05345,0.09282,0.2089,-0.14328,
  0.09302,-0.18579,0.1693,-0.00461,-0.01442,0.15294,-0.11886,-0.04668,-0.31154,0.00343,0.05346,0.18856,0.13264,0.12059,0.06832,-0.20087,0.12282,0.02433,
  -0.00894,0.02715,0.0327,-0.19983,-0.25179,-0.03462,-0.2399,-0.12959,-0.15799,-0.17808,0.13872,-0.03797,0.25718,-0.07719,0.16584,-0.15979,0.27888,-0.13647,
  -0.01428,-0.06139,0.13798,-0.01745,0.30398,-0.24778,-0.00893,0.10356,0.05529,-0.00936,0.15499,0.1162,-0.1097,-0.11303,0.07642,0.08605,0.07839,0.08994,
  -0.13107,-0.02211,0.07604,-0.05932,-0.16381,0.05963,-0.1647,0.23191,0.2354,-0.18188,-0.21558,0.39545,0.16679,0.18344,0.0428,-0.3201,-0.36536,-0.0544,
  -0.08509,0.14924,-0.17696,0.40367,-0.04932,-0.17398,0.07746,-0.07803,0.28556,0.27323,0.38663,-0.00791,0.16369,0.20901,0.12496,-0.1062,0.31564,-0.19737,
  -0.12424,0.33737,-0.00567,-0.06339,0.18478,-0.08296,-0.07795,0.22619,0.13746,-0.02588,0.13613,-0.26104,0.18834,0.25767,0.21981,-0.06902,0.08622,0.08745,
  0.02676,-0.15781,0.1882,-0.00192,0.15591,0.05093,0.22978,0.03659,0.08391,0.12871,-0.25667,0.0605,0.07386,-0.33975,0.05967,0.14515,-0.14849,-0.31188,
  0.08005,0.02025,0.11274,0.11697,0.00606,0.32787,-0.07569,0.12669,0.05446,0.06118,-0.06861,0.22488,0.02676,0.12994,-0.16483,-0.25588,-0.36322,-0.12482,
  0.03524,-0.00954,0.10394,0.09745,0.19364,-0.06362,-0.08762,0.06349,-0.10096,0.01761,0.22838,-0.22992,0.01848,-0.12744,-0.12636,0.05693,-0.12861,-0.06291,
  0.00246,0.1184,0.03763,0.39462,0.24574,0.1896,-0.00997,0.00448,-0.16795,-0.02851,-0.02209,-0.10995,-0.04756,0.05355,0.20118,-0.01524,0.14557,0.06016,
  -0.27776,0.26283,-0.06896,0.05411,0.09649,-0.13798,0.17458,0.0592,0.14534,0.27895,0.03871,-0.08654,-0.13604,0.01869,0.0276,-0.12747,-0.09277,0.07369,
  0.12278,-0.12364,0.09318,0.08403,0.30324,-0.1021,-0.00375,0.12908,-0.06706,0.03416,-0.05273,-0.14963,0.34267,0.0812,0.00312,0.20651,0.10535,0.06617,
  0.21345,0.04486,-0.15399,0.02892,-0.28999,0.10264,-0.04267,0.18723,-0.14753,0.36439,-0.08862,0.18723,0.14864,-0.12335,0.02955,0.00936,-0.12704,-0.22993,
  -0.12162,-0.30041,0.23605,0.25689,-0.13791,0.23464,0.23996,0.20072,-0.04626,0.24565,-0.13952,0.2588,-0.1365,-0.121,0.13518,0.0478,0.18972,0.05733,
  -0.45795,-0.11561,0.01302,-0.23352,0.24229,-0.00413,-0.26427,-0.15258,0.13423,-0.12069,-0.13594,-0.15612,0.17768,-0.18655,-0.10101,-0.03901,0.45128,0.07906,
  -0.02048,0.14454,0.18118,0.06862,0.1234,-0.02218,-0.16929,0.20068,0.07796,0.19402,0.10504,-0.09195,-0.23989,-0.36728,-0.19277,-0.06699,-0.05179,0.14748,
  -0.01732,-0.05982,0.13996,-0.31586,-0.01672,0.07015,-0.13648,0.06946,0.20893,-0.18187,-0.15344,-0.2231,0.05687,0.05298,-0.07773,0.1904,-0.05552,0.00245,
  0.25568,0.11611,-0.14185,0.13807,0.11789,0.12857,-0.03145,-0.00946,0.23853,0.05529,0.08775,0.11198,-0.02402,-0.1166,-0.24267,-0.1681,0.01303,0.0784,
  -0.24135,-0.07546,0.11868,0.22442,-0.05785,-0.02041,0.20417,0.13051,-0.23414,-0.12198,-0.06838,0.11258,0.04112,-0.05769,0.15119,-0.04741,0.15818,-0.07718,
  0.07585,0.30569,-0.11363,-0.04655,0.07246,-0.05587,-0.02114,0.3161,-0.01247,0.15595
]);

const b2 = new Float32Array([
  0.04113,0.08414,0.0792,-0.00638,0.07302,-0.02543,0.14897,-0.0851,0.08274,-0.13507,-0.11486,0.07195,0.03522,0.04632,0.0112,-0.01465,0.1683,0.08733,
  0.08659,-0.0563
]);

const W3 = new Float32Array([
  -0.05548,-0.03968,0.36423,0.09839,0.12458,0.21532,0.24449,-0.08809,0.41715,-0.09494,0.3722,0.10095,-0.05931,-0.2588,-0.25643,-0.16302,0.14561,0.0492,
  0.35015,0.11725,-0.00181,0.20713,0.16218,-0.45365,0.20949,-0.22364,0.48156,-0.27213,0.17427,-0.15353,-0.3469,0.39537,0.08382,-0.08155,-0.28111,0.0198,
  0.01324,0.2836,0.10912,-0.22808,-0.12971,-0.20898,-0.25252,0.4502,0.06769,0.24826,-0.15032,-0.05116,0.03052,-0.1693,-0.05349,0.63027,0.35291,-0.13735,
  0.06883,-0.14032,0.69326,0.02123,0.38926,-0.38451,-0.06462,-0.44253,0.33145,0.23218,-0.14958,-0.08808,0.01688,-0.39005,0.2933,0.194,0.16879,-0.29703,
  0.46351,-0.27274,-0.28646,0.20536,0.01928,0.49037,0.21117,0.18508,0.20412,-0.13297,0.204,-0.13804,0.15263,-0.07587,0.14017,0.01686,0.21633,-0.12634,
  -0.2331,0.21393,-0.12351,-0.46578,0.15813,0.07006,0.12172,0.32772,0.19429,-0.42264
]);

const b3 = new Float32Array([0.09613, 0.58899, 0.07525, -0.04313, 0.10664]);

// Reusable zero-allocation forward pass scratch buffers
const _x = new Float32Array(IN);
const _a1 = new Float32Array(H1);
const _a2 = new Float32Array(H2);
const _out = new Float32Array(OUT);

function gelu(x) {
  return 0.5 * x * (1 + Math.tanh(0.7978845608 * (x + 0.044715 * x * x * x)));
}

function silu(x) {
  const c = x < -20 ? -20 : x > 20 ? 20 : x;
  return x / (1 + Math.exp(-c));
}

function encodeEntityGroup(type) {
  if (type === 'vertex' || type === 'endpoint' || type === 'handle' || type === 'intersection' || type === 'cardinal' || type === 'point') {
    return 0; // vertex/point class
  }
  if (type === 'segment' || type === 'midpoint' || type === 'edge' || type === 'curve') {
    return 1; // segment/edge class
  }
  return 2; // object/bounds/center class
}

/**
 * Evaluates all 1,373 synaptic parameters for a geometric proximity pair.
 */
export function evaluateProximityPairNN({
  distance = 0,
  proximityRadius = 96,
  dx = 0,
  dy = 0,
  sourceKind = 'object',
  targetKind = 'object',
  tangentAlignment = 0,
  curvature = 0,
  overlapRatio = 0,
  sizeRatio = 0.7,
  zoom = 1,
  priorityHint = 0.7,
} = {}) {
  const rad = Math.max(1e-3, proximityRadius);
  const dSafe = Number.isFinite(distance) ? Math.max(0, distance) : rad * 1.5;
  const dNorm = clamp(dSafe / rad, 0, 1.5);
  const invSq = 1 / (1 + 5.0 * dNorm * dNorm);
  const expDecay = Math.exp(-2.8 * dNorm);

  const absDx = Number.isFinite(dx) ? Math.abs(dx) : 0;
  const absDy = Number.isFinite(dy) ? Math.abs(dy) : 0;
  const dxNorm = clamp(absDx / rad, 0, 1.4);
  const dyNorm = clamp(absDy / rad, 0, 1.4);
  const vecLen = Math.hypot(absDx, absDy);
  const cosMax = vecLen > 1e-6 ? Math.max(absDx, absDy) / vecLen : 1;
  const axisAlign = clamp((cosMax - 0.7071) / 0.2929, 0, 1);

  const srcGrp = encodeEntityGroup(sourceKind);
  const tgtGrp = encodeEntityGroup(targetKind);
  const zoomNorm = clamp(Math.log2(clamp(zoom || 1, 0.1, 16) * 4) / 6, 0, 1);

  _x[0] = dNorm;
  _x[1] = invSq;
  _x[2] = expDecay;
  _x[3] = dxNorm;
  _x[4] = dyNorm;
  _x[5] = axisAlign;
  _x[6] = srcGrp === 0 ? 1 : 0;
  _x[7] = srcGrp === 1 ? 1 : 0;
  _x[8] = srcGrp === 2 ? 1 : 0;
  _x[9] = tgtGrp === 0 ? 1 : 0;
  _x[10] = tgtGrp === 1 ? 1 : 0;
  _x[11] = tgtGrp === 2 ? 1 : 0;
  _x[12] = clamp(tangentAlignment, 0, 1);
  _x[13] = clamp(curvature, 0, 1);
  _x[14] = clamp(overlapRatio, 0, 1);
  _x[15] = clamp(sizeRatio, 0, 1);
  _x[16] = zoomNorm;
  _x[17] = clamp(priorityHint, 0, 1);

  for (let i = 0; i < H1; i++) {
    let sum = b1[i];
    const off = i * IN;
    for (let j = 0; j < IN; j++) sum += W1[off + j] * _x[j];
    _a1[i] = gelu(sum);
  }

  for (let i = 0; i < H2; i++) {
    let sum = b2[i];
    const off = i * H1;
    for (let j = 0; j < H1; j++) sum += W2[off + j] * _a1[j];
    _a2[i] = silu(sum);
  }

  for (let i = 0; i < OUT; i++) {
    let sum = b3[i];
    const off = i * H2;
    for (let j = 0; j < H2; j++) sum += W3[off + j] * _a2[j];
    _out[i] = sum;
  }

  return {
    affinityScore: clamp(_out[0], 0, 1),
    magneticPull: clamp(_out[1], 0.4, 1.45),
    alignmentUrgency: clamp(_out[2], 0, 1),
    collisionProximity: clamp(_out[3], 0, 1),
    guidePriority: clamp(_out[4], 0, 1),
    paramCount: PROXIMITY_NN_INFO.paramCount,
  };
}

/**
 * Closest pair of points and overlap metric between two axis-aligned boxes.
 */
export function closestPointsBetweenBoxes(a, b) {
  const ox = Math.min(a.right, b.right) - Math.max(a.x, b.x);
  const oy = Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y);
  const minArea = Math.max(1, Math.min(a.width * a.height, b.width * b.height));

  if (ox > 0 && oy > 0) {
    const overlapArea = ox * oy;
    const overlapRatio = clamp(overlapArea / minArea, 0.05, 1);
    const ix = (Math.max(a.x, b.x) + Math.min(a.right, b.right)) * 0.5;
    const iy = (Math.max(a.y, b.y) + Math.min(a.bottom, b.bottom)) * 0.5;
    return {
      x1: ix,
      y1: iy,
      x2: ix,
      y2: iy,
      dist: 0,
      overlapRatio,
      overlaps: true,
    };
  }

  const pxA = clamp(b.cx, a.x, a.right);
  const pyA = clamp(b.cy, a.y, a.bottom);
  const pxB = clamp(pxA, b.x, b.right);
  const pyB = clamp(pyA, b.y, b.bottom);
  // Refine on box A against (pxB, pyB) for exact Euclidean edge/corner gap
  const rxA = clamp(pxB, a.x, a.right);
  const ryA = clamp(pyB, a.y, a.bottom);
  const rxB = clamp(rxA, b.x, b.right);
  const ryB = clamp(ryA, b.y, b.bottom);
  return {
    x1: rxA,
    y1: ryA,
    x2: rxB,
    y2: ryB,
    dist: Math.hypot(rxB - rxA, ryB - ryA),
    overlapRatio: 0,
    overlaps: false,
  };
}

/**
 * Exact/high-precision closest points between two straight or cubic Bezier segments.
 */
export function closestPointsBetweenSegments(segA, segB) {
  const minAX = Math.min(segA.p0.x, segA.p1.x, segA.p2.x, segA.p3.x);
  const maxAX = Math.max(segA.p0.x, segA.p1.x, segA.p2.x, segA.p3.x);
  const minAY = Math.min(segA.p0.y, segA.p1.y, segA.p2.y, segA.p3.y);
  const maxAY = Math.max(segA.p0.y, segA.p1.y, segA.p2.y, segA.p3.y);
  const minBX = Math.min(segB.p0.x, segB.p1.x, segB.p2.x, segB.p3.x);
  const maxBX = Math.max(segB.p0.x, segB.p1.x, segB.p2.x, segB.p3.x);
  const minBY = Math.min(segB.p0.y, segB.p1.y, segB.p2.y, segB.p3.y);
  const maxBY = Math.max(segB.p0.y, segB.p1.y, segB.p2.y, segB.p3.y);
  const aabbOverlap = maxAX >= minBX && maxBX >= minAX && maxAY >= minBY && maxBY >= minAY;

  // Fast intersection check only when AABBs overlap
  if (aabbOverlap) {
    const hits = findSegmentIntersectionsWorld(segA, segB);
    if (hits && hits.length > 0) {
      const h = hits[0];
      const tA = evalSegmentTangent(segA, h.tA ?? 0.5);
      const tB = evalSegmentTangent(segB, h.tB ?? 0.5);
      return {
        pA: h.pt,
        pB: h.pt,
        tA: h.tA ?? 0.5,
        tB: h.tB ?? 0.5,
        dist: 0,
        tangentAlign: Math.abs(tA.x * tB.x + tA.y * tB.y),
        intersects: true,
      };
    }
  }

  if (!segA.isCurved && !segB.isCurved) {
    const candidates = [
      { pt: segA.p0, proj: closestPointOnSegmentWorld(segB, segA.p0), swap: false, tSelf: 0 },
      { pt: segA.p3, proj: closestPointOnSegmentWorld(segB, segA.p3), swap: false, tSelf: 1 },
      { pt: segB.p0, proj: closestPointOnSegmentWorld(segA, segB.p0), swap: true, tSelf: 0 },
      { pt: segB.p3, proj: closestPointOnSegmentWorld(segA, segB.p3), swap: true, tSelf: 1 },
    ];
    let best = candidates[0];
    for (let i = 1; i < candidates.length; i++) {
      if (candidates[i].proj.dist < best.proj.dist) best = candidates[i];
    }
    const tA = best.swap ? best.proj.t : best.tSelf;
    const tB = best.swap ? best.tSelf : best.proj.t;
    const pA = best.swap ? best.proj.pt : best.pt;
    const pB = best.swap ? best.pt : best.proj.pt;
    const tanA = evalSegmentTangent(segA, tA);
    const tanB = evalSegmentTangent(segB, tB);
    return {
      pA,
      pB,
      tA,
      tB,
      dist: best.proj.dist,
      tangentAlign: Math.abs(tanA.x * tanB.x + tanA.y * tanB.y),
      intersects: false,
    };
  }

  const samplesA = segA.isCurved ? 7 : 4;
  const samplesB = segB.isCurved ? 7 : 4;
  const ptsA = [];
  const ptsB = [];
  for (let i = 0; i <= samplesA; i++) {
    const t = i / samplesA;
    ptsA.push({
      t,
      pt: segA.isCurved
        ? evalCubicBezier(segA.p0, segA.p1, segA.p2, segA.p3, t)
        : { x: segA.p0.x + (segA.p3.x - segA.p0.x) * t, y: segA.p0.y + (segA.p3.y - segA.p0.y) * t },
    });
  }
  for (let j = 0; j <= samplesB; j++) {
    const t = j / samplesB;
    ptsB.push({
      t,
      pt: segB.isCurved
        ? evalCubicBezier(segB.p0, segB.p1, segB.p2, segB.p3, t)
        : { x: segB.p0.x + (segB.p3.x - segB.p0.x) * t, y: segB.p0.y + (segB.p3.y - segB.p0.y) * t },
    });
  }

  let bestTA = 0.5;
  let bestTB = 0.5;
  let bestPA = ptsA[0].pt;
  let bestPB = ptsB[0].pt;
  let bestD2 = Infinity;

  for (let i = 0; i < ptsA.length; i++) {
    const a = ptsA[i];
    for (let j = 0; j < ptsB.length; j++) {
      const b = ptsB[j];
      const dx = b.pt.x - a.pt.x;
      const dy = b.pt.y - a.pt.y;
      const d2 = dx * dx + dy * dy;
      if (d2 < bestD2) {
        bestD2 = d2;
        bestTA = a.t;
        bestTB = b.t;
        bestPA = a.pt;
        bestPB = b.pt;
      }
    }
  }

  // Coordinate-wise refinement around (bestTA, bestTB)
  let stepA = 0.5 / samplesA;
  let stepB = 0.5 / samplesB;
  for (let iter = 0; iter < 4; iter++) {
    const projB = closestPointOnSegmentWorld(segB, bestPA);
    if (projB.dist * projB.dist <= bestD2) {
      bestTB = projB.t;
      bestPB = projB.pt;
      bestD2 = projB.dist * projB.dist;
    }
    const projA = closestPointOnSegmentWorld(segA, bestPB);
    if (projA.dist * projA.dist <= bestD2) {
      bestTA = projA.t;
      bestPA = projA.pt;
      bestD2 = projA.dist * projA.dist;
    }
    stepA *= 0.5;
    stepB *= 0.5;
    void stepA;
    void stepB;
  }

  const tanA = evalSegmentTangent(segA, bestTA);
  const tanB = evalSegmentTangent(segB, bestTB);
  return {
    pA: bestPA,
    pB: bestPB,
    tA: bestTA,
    tB: bestTB,
    dist: Math.sqrt(bestD2),
    tangentAlign: Math.abs(tanA.x * tanB.x + tanA.y * tanB.y),
    intersects: false,
  };
}

function getWorldSegmentsForObject(obj, dxBase = 0, dyBase = 0, maxSegs = 14) {
  if (!obj) return [];
  const segs = [];
  if (obj.kind === 'path' || obj.kind === 'shape') {
    const subs = obj.kind === 'path'
      ? getSubpaths(obj)
      : [{ id: 'shape', ...shapeToAnchors(obj) }];
    for (let si = 0; si < subs.length; si++) {
      const sp = subs[si];
      const n = sp.anchors?.length || 0;
      const count = sp.closed ? n : Math.max(0, n - 1);
      for (let k = 0; k < count; k++) {
        if (segs.length >= maxSegs) return segs;
        const a = sp.anchors[k];
        const b = sp.anchors[(k + 1) % n];
        const p0 = localToWorld(obj, a);
        const p3 = localToWorld(obj, b);
        const p1 = a.outHandle ? localToWorld(obj, a.outHandle) : p0;
        const p2 = b.inHandle ? localToWorld(obj, b.inHandle) : p3;
        segs.push({
          objId: obj.id,
          subIdx: si,
          segIdx: k,
          p0: { x: p0.x + dxBase, y: p0.y + dyBase },
          p1: { x: p1.x + dxBase, y: p1.y + dyBase },
          p2: { x: p2.x + dxBase, y: p2.y + dyBase },
          p3: { x: p3.x + dxBase, y: p3.y + dyBase },
          isCurved: Boolean(a.outHandle || b.inHandle),
        });
      }
    }
    return segs;
  }

  // Fallback box edges for groups / text / images / etc.
  const b = getObjectBBox(obj);
  const tl = { x: b.x + dxBase, y: b.y + dyBase };
  const tr = { x: b.right + dxBase, y: b.y + dyBase };
  const br = { x: b.right + dxBase, y: b.bottom + dyBase };
  const bl = { x: b.x + dxBase, y: b.bottom + dyBase };
  return [
    { objId: obj.id, subIdx: 0, segIdx: 0, p0: tl, p1: tl, p2: tr, p3: tr, isCurved: false },
    { objId: obj.id, subIdx: 0, segIdx: 1, p0: tr, p1: tr, p2: br, p3: br, isCurved: false },
    { objId: obj.id, subIdx: 0, segIdx: 2, p0: br, p1: br, p2: bl, p3: bl, isCurved: false },
    { objId: obj.id, subIdx: 0, segIdx: 3, p0: bl, p1: bl, p2: tl, p3: tl, isCurved: false },
  ];
}

function formatProximityTag(srcType, tgtType, distVal, overlaps = false) {
  const pxText = distVal < 0.5 ? (overlaps ? 'Sobrep.' : 'Contato') : `${distVal < 10 ? distVal.toFixed(1) : Math.round(distVal)} px`;
  const labels = {
    vertex: 'Vértice',
    endpoint: 'Extrem.',
    handle: 'Alça',
    segment: 'Seg.',
    midpoint: 'Médio',
    cardinal: 'Quadr.',
    center: 'Centro',
    intersection: 'Intersec.',
    object: 'Obj.',
    artboard: 'Pranch.',
  };
  const tgtLabel = labels[tgtType] || 'Alvo';
  if (srcType === 'segment' && tgtType === 'segment') return `${pxText} · Seg↔Seg`;
  if (srcType === 'vertex' && tgtType === 'vertex') return `${pxText} · Vért↔Vért`;
  return `${pxText} · ${tgtLabel}`;
}

/**
 * Computes real-time neural proximity field & visual links between an active source
 * (object, moving vertices/handles, segments, or cursor point) and nearby scene geometry
 * (objects, segments, Bezier curves, vertices, endpoints, midpoints, handles, centers).
 */
export function computeRealtimeProximityField(doc, source, options = {}) {
  if (!doc || !source) {
    return { links: [], maxAffinity: 0, maxCollision: 0, bestScore: 0 };
  }

  const {
    zoom = 1,
    cfg = {},
    cache = null,
    spatialIndex = null,
    proximityRangeWorld = 96 / Math.max(0.05, zoom),
    maxLinks = 3,
    minDisplayPriority = 0.24,
  } = options;

  const rad = Math.max(8, proximityRangeWorld);
  const idxObj = cache?.nodeIndex || spatialIndex || (() => {
    const idx = new SpatialNodeIndex(Math.max(48, rad * 1.5));
    idx.indexDocument(doc, {
      includeLocked: cfg.snapLockedObjects,
      includeHidden: cfg.snapHiddenObjects,
    });
    return idx;
  })();

  const rawCandidates = [];

  const pushEvaluated = ({
    x1,
    y1,
    x2,
    y2,
    distance,
    srcType,
    tgtType,
    targetId = null,
    tangentAlignment = 0,
    curvature = 0,
    overlapRatio = 0,
    sizeRatio = 0.7,
    priorityHint = 0.7,
    overlaps = false,
  }) => {
    if (!Number.isFinite(x1) || !Number.isFinite(y1) || !Number.isFinite(x2) || !Number.isFinite(y2)) return;
    if (distance > rad && overlapRatio <= 0) return;
    const nn = evaluateProximityPairNN({
      distance,
      proximityRadius: rad,
      dx: x2 - x1,
      dy: y2 - y1,
      sourceKind: srcType,
      targetKind: tgtType,
      tangentAlignment,
      curvature,
      overlapRatio,
      sizeRatio,
      zoom,
      priorityHint,
    });
    if (nn.guidePriority < minDisplayPriority) return;
    rawCandidates.push({
      kind: 'proximity',
      x1,
      y1,
      x2,
      y2,
      dist: distance,
      srcType,
      tgtType,
      targetId,
      overlaps,
      label: formatProximityTag(srcType, tgtType, distance, overlaps),
      ...nn,
    });
  };

  if (source.kind === 'object' && source.box) {
    const box = source.box;
    const movingSet = source.movingSet || new Set();
    const nearEntries = cache
      ? cache.queryNearbyObjects(box.x, box.y, box.right, box.bottom, rad)
      : Object.values(doc.objects || {})
          .filter((o) => o && !movingSet.has(o.id) && (cfg.snapHiddenObjects || o.visible !== false) && (cfg.snapLockedObjects || o.locked !== true))
          .map((o) => {
            const b = getObjectBBox(o);
            return { id: o.id, obj: o, box: b, corners: [{ x: b.x, y: b.y }, { x: b.right, y: b.y }, { x: b.right, y: b.bottom }, { x: b.x, y: b.bottom }], edgeMidpoints: [], vertices: [], circleCardinals: [], geoCenter: { x: b.cx, y: b.cy } };
          });

    const srcArea = Math.max(1, box.width * box.height);
    const dxBase = source.dxBase || 0;
    const dyBase = source.dyBase || 0;
    const firstId = movingSet.size === 1 ? Array.from(movingSet)[0] : null;
    const movingObj = firstId ? doc.objects?.[firstId] : null;
    const movingGeom = source.movingGeom || (firstId ? cache?.entryById?.get(firstId) : null);

    // Sample representative moving points (corners, center, cardinals, path vertices)
    const srcPts = [
      { x: box.x, y: box.y, type: 'vertex' },
      { x: box.right, y: box.y, type: 'vertex' },
      { x: box.right, y: box.bottom, type: 'vertex' },
      { x: box.x, y: box.bottom, type: 'vertex' },
      { x: box.cx, y: box.cy, type: 'center' },
    ];
    if (movingGeom?.vertices?.length) {
      const step = Math.max(1, Math.ceil(movingGeom.vertices.length / 10));
      for (let i = 0; i < movingGeom.vertices.length; i += step) {
        const v = movingGeom.vertices[i];
        srcPts.push({ x: v.x + dxBase, y: v.y + dyBase, type: 'vertex' });
      }
    }
    if (movingGeom?.circleCardinals?.length) {
      for (let i = 1; i < movingGeom.circleCardinals.length; i++) {
        const c = movingGeom.circleCardinals[i];
        srcPts.push({ x: c.x + dxBase, y: c.y + dyBase, type: 'cardinal' });
      }
    }

    const srcSegs = source.movingSegments || (movingObj ? getWorldSegmentsForObject(movingObj, dxBase, dyBase, 6) : []);

    let checkedObjs = 0;
    for (const ne of nearEntries) {
      if (movingSet.has(ne.id)) continue;
      if (checkedObjs >= 14) break;
      checkedObjs++;

      const tgtArea = Math.max(1, ne.box.width * ne.box.height);
      const sizeRatio = clamp(Math.min(srcArea, tgtArea) / Math.max(srcArea, tgtArea), 0.1, 1);

      // 1. Object <-> Object bounding/contact gap & overlap
      const boxPair = closestPointsBetweenBoxes(box, ne.box);
      if (boxPair.dist <= rad || boxPair.overlaps) {
        pushEvaluated({
          x1: boxPair.x1,
          y1: boxPair.y1,
          x2: boxPair.x2,
          y2: boxPair.y2,
          distance: boxPair.dist,
          srcType: 'object',
          tgtType: 'object',
          targetId: ne.id,
          overlapRatio: boxPair.overlapRatio,
          sizeRatio,
          priorityHint: boxPair.overlaps ? 0.92 : 0.72,
          overlaps: boxPair.overlaps,
        });
      }

      // 2. Moving object key points <-> target object vertices, cardinals, midpoints, center
      const tgtPts = [];
      if (ne.vertices?.length) {
        const vStep = Math.max(1, Math.ceil(ne.vertices.length / 12));
        for (let i = 0; i < ne.vertices.length; i += vStep) {
          tgtPts.push({ x: ne.vertices[i].x, y: ne.vertices[i].y, type: 'vertex', pri: 0.92 });
        }
      }
      if (ne.circleCardinals?.length) {
        ne.circleCardinals.forEach((p, idx) => tgtPts.push({ x: p.x, y: p.y, type: idx === 0 ? 'center' : 'cardinal', pri: 0.85 }));
      }
      if (ne.edgeMidpoints?.length) {
        ne.edgeMidpoints.forEach((m) => tgtPts.push({ x: m.x, y: m.y, type: 'midpoint', pri: 0.76 }));
      }
      tgtPts.push({ x: ne.box.cx, y: ne.box.cy, type: 'center', pri: 0.74 });

      let bestPtPair = null;
      for (let i = 0; i < srcPts.length; i++) {
        const sp = srcPts[i];
        for (let j = 0; j < tgtPts.length; j++) {
          const tp = tgtPts[j];
          const d = Math.hypot(tp.x - sp.x, tp.y - sp.y);
          if (d <= rad && (!bestPtPair || d < bestPtPair.d)) {
            bestPtPair = { sp, tp, d };
          }
        }
      }
      if (bestPtPair) {
        pushEvaluated({
          x1: bestPtPair.sp.x,
          y1: bestPtPair.sp.y,
          x2: bestPtPair.tp.x,
          y2: bestPtPair.tp.y,
          distance: bestPtPair.d,
          srcType: bestPtPair.sp.type,
          tgtType: bestPtPair.tp.type,
          targetId: ne.id,
          sizeRatio,
          priorityHint: bestPtPair.tp.pri,
        });
      }
    }

    // 3. Moving object segments/vertices <-> nearby scene segments (including curved Beziers)
    const nearSegs = idxObj.querySegments(box.cx, box.cy, Math.hypot(box.width, box.height) * 0.55 + rad);
    let checkedSegs = 0;
    for (const s of nearSegs) {
      if (movingSet.has(s.objId)) continue;
      if (checkedSegs >= 10) break;
      checkedSegs++;

      // Check moving object points against this scene segment
      let bestSP = null;
      for (let i = 0; i < Math.min(srcPts.length, 10); i++) {
        const proj = closestPointOnSegmentWorld(s, srcPts[i]);
        if (proj.dist <= rad && (!bestSP || proj.dist < bestSP.dist)) {
          bestSP = { src: srcPts[i], proj };
        }
      }
      if (bestSP) {
        const tan = evalSegmentTangent(s, bestSP.proj.t);
        const vx = bestSP.proj.pt.x - bestSP.src.x;
        const vy = bestSP.proj.pt.y - bestSP.src.y;
        const vLen = Math.hypot(vx, vy) || 1;
        const tanAlign = Math.abs((vx / vLen) * tan.x + (vy / vLen) * tan.y);
        pushEvaluated({
          x1: bestSP.src.x,
          y1: bestSP.src.y,
          x2: bestSP.proj.pt.x,
          y2: bestSP.proj.pt.y,
          distance: bestSP.proj.dist,
          srcType: bestSP.src.type,
          tgtType: 'segment',
          targetId: s.objId,
          tangentAlignment: 1 - tanAlign, // orthogonal hit = strong segment proximity
          curvature: s.isCurved ? 1 : 0,
          priorityHint: 0.84,
        });
      }

      // Check moving object segments against this scene segment
      if (srcSegs.length > 0 && checkedSegs <= 6) {
        let bestSegPair = null;
        for (let i = 0; i < Math.min(srcSegs.length, 6); i++) {
          const res = closestPointsBetweenSegments(srcSegs[i], s);
          if (res.dist <= rad && (!bestSegPair || res.dist < bestSegPair.dist)) {
            bestSegPair = { ...res, segA: srcSegs[i] };
          }
        }
        if (bestSegPair) {
          pushEvaluated({
            x1: bestSegPair.pA.x,
            y1: bestSegPair.pA.y,
            x2: bestSegPair.pB.x,
            y2: bestSegPair.pB.y,
            distance: bestSegPair.dist,
            srcType: 'segment',
            tgtType: 'segment',
            targetId: s.objId,
            tangentAlignment: bestSegPair.tangentAlign,
            curvature: (s.isCurved || bestSegPair.segA.isCurved) ? 1 : 0,
            overlapRatio: bestSegPair.intersects ? 0.9 : 0,
            priorityHint: bestSegPair.intersects ? 0.96 : 0.86,
            overlaps: bestSegPair.intersects,
          });
        }
      }
    }
  } else if (source.kind === 'point' || source.kind === 'segment') {
    const pt = source.pt;
    const activeObjId = source.activeObjId || null;
    const movingVertexIds = source.movingVertexIds instanceof Set ? source.movingVertexIds : new Set(source.movingVertexIds || []);
    const excludeSet = source.excludeObjectIds instanceof Set ? source.excludeObjectIds : new Set(source.excludeObjectIds || []);
    const srcType = source.kind === 'segment' ? 'segment' : (source.sourceType || 'vertex');
    const movingSegs = Array.isArray(source.movingSegments) ? source.movingSegments : [];

    // 1. Point/Vertex/Handle/Segment <-> Vertices, Endpoints & Handles
    const nearVerts = idxObj.queryVertices(pt.x, pt.y, rad);
    let vCount = 0;
    for (const v of nearVerts) {
      if (vCount >= 28) break;
      if (excludeSet.has(v.objId)) continue;
      if (v.objId === activeObjId && cfg.snapSamePath === false) continue;
      if (v.objId !== activeObjId && cfg.snapOtherPaths === false) continue;
      if (!cfg.snapSelectedVertices && movingVertexIds.has(v.vtxId)) continue;
      vCount++;

      pushEvaluated({
        x1: pt.x,
        y1: pt.y,
        x2: v.x,
        y2: v.y,
        distance: v.dist,
        srcType,
        tgtType: v.isEndpoint ? 'endpoint' : 'vertex',
        targetId: `${v.objId}:${v.vtxId}`,
        priorityHint: v.isEndpoint ? 0.95 : 0.9,
      });

      if (cfg.toHandles !== false) {
        if (v.inHandleWorld) {
          const dh = dist(pt, v.inHandleWorld);
          if (dh <= rad) {
            pushEvaluated({
              x1: pt.x,
              y1: pt.y,
              x2: v.inHandleWorld.x,
              y2: v.inHandleWorld.y,
              distance: dh,
              srcType,
              tgtType: 'handle',
              targetId: `${v.objId}:${v.vtxId}:in`,
              priorityHint: 0.72,
            });
          }
        }
        if (v.outHandleWorld) {
          const dh = dist(pt, v.outHandleWorld);
          if (dh <= rad) {
            pushEvaluated({
              x1: pt.x,
              y1: pt.y,
              x2: v.outHandleWorld.x,
              y2: v.outHandleWorld.y,
              distance: dh,
              srcType,
              tgtType: 'handle',
              targetId: `${v.objId}:${v.vtxId}:out`,
              priorityHint: 0.72,
            });
          }
        }
      }
    }

    // 2. Point / Moving Segment <-> Nearby Segments & Midpoints
    const nearSegs = idxObj.querySegments(pt.x, pt.y, rad * 1.15);
    let sCount = 0;
    for (const s of nearSegs) {
      if (sCount >= 20) break;
      if (excludeSet.has(s.objId)) continue;
      if (s.objId === activeObjId && cfg.snapSamePath === false) continue;
      if (s.objId !== activeObjId && cfg.snapOtherPaths === false) continue;
      // Skip segments whose endpoints are the currently moving vertex itself
      if (s.objId === activeObjId && movingVertexIds.size > 0) {
        const objs = doc.objects?.[s.objId];
        const subs = objs?.kind === 'path' ? getSubpaths(objs) : null;
        const sp = subs?.[s.subIdx];
        if (sp && sp.anchors?.length) {
          const a = sp.anchors[s.segIdx];
          const b = sp.anchors[(s.segIdx + 1) % sp.anchors.length];
          if ((a && movingVertexIds.has(a.id)) || (b && movingVertexIds.has(b.id))) continue;
        }
      }
      sCount++;

      if (movingSegs.length > 0) {
        let bestPair = null;
        for (let i = 0; i < Math.min(movingSegs.length, 6); i++) {
          const res = closestPointsBetweenSegments(movingSegs[i], s);
          if (res.dist <= rad && (!bestPair || res.dist < bestPair.dist)) {
            bestPair = { ...res, segA: movingSegs[i] };
          }
        }
        if (bestPair) {
          pushEvaluated({
            x1: bestPair.pA.x,
            y1: bestPair.pA.y,
            x2: bestPair.pB.x,
            y2: bestPair.pB.y,
            distance: bestPair.dist,
            srcType: 'segment',
            tgtType: 'segment',
            targetId: `${s.objId}:${s.segKey}`,
            tangentAlignment: bestPair.tangentAlign,
            curvature: (s.isCurved || bestPair.segA.isCurved) ? 1 : 0,
            overlapRatio: bestPair.intersects ? 0.9 : 0,
            priorityHint: bestPair.intersects ? 0.96 : 0.88,
            overlaps: bestPair.intersects,
          });
        }
      } else {
        const tan = evalSegmentTangent(s, s.t ?? 0.5);
        const refTan = source.referenceTangent;
        const tanAlign = refTan ? Math.abs(refTan.x * tan.x + refTan.y * tan.y) : 0.35;
        pushEvaluated({
          x1: pt.x,
          y1: pt.y,
          x2: s.pt.x,
          y2: s.pt.y,
          distance: s.dist,
          srcType,
          tgtType: 'segment',
          targetId: `${s.objId}:${s.segKey}`,
          tangentAlignment: tanAlign,
          curvature: s.isCurved ? 1 : 0,
          priorityHint: 0.84,
        });
      }

      if (s.midpoint) {
        const dm = dist(pt, s.midpoint);
        if (dm <= rad) {
          pushEvaluated({
            x1: pt.x,
            y1: pt.y,
            x2: s.midpoint.x,
            y2: s.midpoint.y,
            distance: dm,
            srcType,
            tgtType: 'midpoint',
            targetId: `${s.objId}:${s.segKey}:mid`,
            priorityHint: 0.8,
          });
        }
      }
    }

    // 3. Point <-> Object Centers / Bounds / Circle Cardinals
    const nearObjs = cache
      ? cache.queryNearbyObjects(pt.x, pt.y, pt.x, pt.y, rad)
      : Object.values(doc.objects || {})
          .filter((o) => o && (cfg.snapHiddenObjects || o.visible !== false) && (cfg.snapLockedObjects || o.locked !== true))
          .map((o) => ({ id: o.id, obj: o, box: getObjectBBox(o) }));

    let oCount = 0;
    for (const ne of nearObjs) {
      if (oCount >= 18) break;
      if (excludeSet.has(ne.id) || ne.id === activeObjId) continue;
      oCount++;
      const b = ne.box;
      const dCenter = dist(pt, { x: b.cx, y: b.cy });
      if (dCenter <= rad) {
        pushEvaluated({
          x1: pt.x,
          y1: pt.y,
          x2: b.cx,
          y2: b.cy,
          distance: dCenter,
          srcType,
          tgtType: 'center',
          targetId: `${ne.id}:center`,
          priorityHint: 0.76,
        });
      }
      const bx = clamp(pt.x, b.x, b.right);
      const by = clamp(pt.y, b.y, b.bottom);
      const dEdge = Math.hypot(bx - pt.x, by - pt.y);
      if (dEdge <= rad) {
        pushEvaluated({
          x1: pt.x,
          y1: pt.y,
          x2: bx,
          y2: by,
          distance: dEdge,
          srcType,
          tgtType: 'object',
          targetId: `${ne.id}:box`,
          overlapRatio: dEdge < 1e-4 ? 0.55 : 0,
          priorityHint: 0.65,
          overlaps: dEdge < 1e-4,
        });
      }
    }
  }

  // Sort by neural guidePriority + affinityScore descending
  rawCandidates.sort((a, b) => {
    const scoreA = a.guidePriority * 0.62 + a.affinityScore * 0.38;
    const scoreB = b.guidePriority * 0.62 + b.affinityScore * 0.38;
    return scoreB - scoreA;
  });

  // Deduplicate spatially close or identical target-object links to keep overlay clean
  const selected = [];
  const usedTargets = new Set();
  const minSep = 10 / Math.max(0.1, zoom);

  for (const cand of rawCandidates) {
    if (selected.length >= maxLinks) break;
    const tKey = `${cand.targetId || ''}:${cand.tgtType}`;
    if (cand.targetId && usedTargets.has(tKey)) continue;
    const tooClose = selected.some(
      (s) =>
        Math.hypot(s.x2 - cand.x2, s.y2 - cand.y2) < minSep &&
        Math.hypot(s.x1 - cand.x1, s.y1 - cand.y1) < minSep
    );
    if (tooClose) continue;
    if (cand.targetId) usedTargets.add(tKey);
    selected.push(cand);
  }

  let maxAffinity = 0;
  let maxCollision = 0;
  let bestScore = 0;
  for (const item of selected) {
    if (item.affinityScore > maxAffinity) maxAffinity = item.affinityScore;
    if (item.collisionProximity > maxCollision) maxCollision = item.collisionProximity;
    const sc = item.guidePriority * 0.62 + item.affinityScore * 0.38;
    if (sc > bestScore) bestScore = sc;
  }

  return {
    links: selected,
    maxAffinity,
    maxCollision,
    bestScore,
  };
}
