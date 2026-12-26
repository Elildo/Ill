import { createId } from '../core/id.js';
import { cloneDeep, createDefaultFill, createDefaultStroke, createPathObject } from '../core/objectManager.js';
import { clamp, dist, evalCubicBezier, lerpVec, pointInPolygon } from './math.js';
import { applySubpathsToObject, getResolvedSubpaths, shapeToAnchors } from './pathParser.js';
import { localToWorld, normalizePathObjectWorld } from './nodeEngine.js';

/**
 * Robust Object-Vertex Connection Neural Network (MLP)
 * Architecture: 20 -> 36 (GELU) -> 24 (SiLU) -> 4 (Sigmoid)
 * Total synaptic parameters: 1,744 (Float32Array, zero-allocation forward pass).
 *
 * Evaluates candidate vertex pairs (vA on Object A, vB on Object B) using exterior
 * clearance, outward normals, corner sharpness, open endpoints, tangent continuity,
 * and axial alignment to compute:
 *   [0] connectionScore  — optimality of connecting vA <-> vB [0..1]
 *   [1] curvePreference  — smooth Bezier bridge suitability vs crisp straight segment [0..1]
 *   [2] handleTension    — optimal cubic handle tension ratio [0.15..0.52]
 *   [3] bridgeConfidence — suitability for parallel dual-segment bridge [0..1]
 */
export const OBJECT_CONNECT_NN_INFO = Object.freeze({
  architecture: '20 → 36 (GELU) → 24 (SiLU) → 4',
  inputSize: 20,
  hidden1: 36,
  hidden2: 24,
  outputSize: 4,
  paramCount: 1744,
});

const IN = 20;
const H1 = 36;
const H2 = 24;
const OUT = 4;

const W1 = new Float32Array([
  -0.31596,-0.39213,-0.19784,-0.35289,0.23025,-0.1555,0.1509,-0.32209,-0.18079,-0.48511,-0.31684,-0.12801,0.22132,-0.05406,0.14022,-0.24232,-0.33666,0.04007,-0.2805,-0.04315,
  0.19771,0.11694,0.10151,-0.04404,0.01916,0.38105,0.1609,-0.01969,-0.11949,-0.09591,0.05267,0.19091,0.16525,-0.25886,0.52147,0.10834,-0.1096,0.24023,0.09757,-0.1182,
  -0.59327,-0.29125,-0.31476,-0.19342,0.49304,0.19729,-0.0266,-0.9805,-0.21815,-0.22318,0.0912,0.20029,-0.064,-0.60855,-0.10782,-0.40812,-0.63176,-0.11316,-0.34761,-0.37112,
  -0.05555,0.05866,0.09238,-0.15468,0.16238,-0.1716,0.11873,0.07058,0.24996,0.05962,0.05256,0.0524,0.16852,0.18397,-0.31006,0.3205,0.31829,-0.06045,-0.15324,0.13554,
  0.08263,0.02635,-0.11218,0.16708,-0.16986,0.22419,0.15221,-0.13569,-0.02904,0.38394,0.07917,0.05634,0.43148,0.44937,-0.12599,0.1195,0.29911,-0.20135,-0.00779,0.22643,
  0.08214,-0.00706,0.04574,0.01739,-0.00062,0.00351,-0.04986,-0.04419,0.02781,-0.01363,0.05055,0.09421,-0.62903,0.52003,0.27144,-0.10425,-0.25865,0.19024,0.04157,-0.05078,
  0.04473,0.30836,-0.1441,-0.01995,0.15235,-0.19537,-0.22405,0.25772,0.00713,0.08166,-0.051,-0.08939,-0.00499,0.18055,-0.47677,0.14606,0.04039,-0.22669,0.09979,0.13694,
  0.32563,0.17888,0.1295,0.14595,0.24892,-0.2708,-0.13611,-0.06862,0.03322,-0.03743,0.0555,-0.16494,0.06884,-0.10826,0.09815,0.08038,-0.08584,0.2692,-0.06279,0.01697,
  -0.19527,-0.33015,-0.09499,-0.21881,0.04201,-0.07797,-0.09741,-0.44008,0.20631,-0.2921,-0.19649,-0.05061,-0.46182,-0.63964,-0.69161,-0.20789,0.1628,-0.95021,-0.11128,-0.21195,
  0.08873,-0.00775,-0.02418,0.31895,-0.3634,-0.03375,-0.0912,0.36032,0.36355,0.12194,0.07116,0.4414,-0.04866,-0.06683,0.08111,0.19801,0.24431,0.03467,0.14845,-0.0399,
  0.30829,0.15518,-0.01167,-0.13812,0.7048,-0.0715,0.25122,-0.07948,0.16347,-0.06134,0.0154,-0.02435,-0.17779,0.12949,0.11724,0.56473,0.01424,0.12781,-0.1021,-0.1047,
  -0.58566,0.07653,0.4067,0.15517,0.52997,0.28361,0.06824,0.11129,0.1223,0.07827,0.24942,0.14634,-0.10085,0.20507,-0.285,0.44436,-0.14182,-0.08432,0.03783,0.01592,
  -0.76084,-0.01608,0.15812,-0.05528,-0.00436,0.23272,0.02373,0.0485,0.12464,0.11386,0.04746,0.1243,-0.12879,0.28508,0.16061,0.0666,-0.01462,0.0436,0.22523,-0.08486,
  -0.00505,0.04802,-0.16017,-0.08235,-0.04669,-0.07594,-0.00426,0.02643,0.10936,0.02231,0.11116,0.15074,0.29183,-0.63212,0.36615,0.01635,-0.39572,0.30439,0.022,-0.0536,
  -0.00197,-0.01681,0.41863,0.16447,-0.19349,0.0835,0.41669,0.11711,0.07474,-0.07629,0.19061,0.10469,0.08153,0.33994,0.3729,0.05217,-0.00021,0.22615,0.03381,0.45654,
  0.08136,0.05528,0.3663,0.18851,-0.10417,-0.1142,-0.01869,0.20158,0.10295,-0.1654,0.1093,0.20795,0.03026,-0.45207,0.28367,0.00113,0.05798,0.38255,-0.1674,0.38982,
  -0.03456,0.03349,0.11946,-0.06376,0.08137,-0.04723,-0.09273,-0.06198,-0.02402,-0.09399,-0.09417,-0.17726,0.15462,0.12213,-0.42237,0.18234,0.36021,-0.25848,0.06168,0.1247,
  -0.05513,0.00462,0.05505,0.21083,-0.39488,0.14527,0.10531,0.24218,-0.07113,-0.02233,-0.02127,-0.00159,0.1379,-0.12253,-0.13337,0.25483,-0.0706,-0.12276,0.21646,0.03231,
  -0.07397,-0.20814,-0.04779,-0.07582,0.56514,0.05238,0.3598,-0.34406,-0.13025,0.04319,0.0872,-0.02337,-0.0335,0.14466,-0.30326,0.01072,-0.02049,-0.09298,0.2107,0.19183,
  0.16563,-0.12976,0.15024,-0.00188,0.06557,0.22587,-0.0953,-0.08511,-0.1246,-0.16388,0.00025,0.03596,0.55299,0.5635,-0.067,-0.17248,0.10542,-0.0674,0.03156,-0.11966,
  -0.80013,0.0902,-0.23818,0.00353,-0.17427,-0.20835,-0.31658,-0.6994,-0.07379,-0.02963,-0.11696,-0.22041,0.22396,-0.54113,0.22861,-0.16389,0.016,0.03966,-0.01806,-0.50252,
  0.40515,0.28964,-0.07096,-0.14093,0.40441,0.27742,-0.16368,0.15293,0.19191,0.19202,0.06584,0.28227,0.02142,0.07559,0.7483,-0.19924,-0.17667,-0.05328,0.19667,0.20468,
  0.52329,0.21444,0.26389,0.04956,0.15487,0.23225,0.10485,0.15003,0.06196,0.00264,-0.0195,0.06703,-0.05373,0.32075,-0.21608,0.211,0.5077,-0.32936,0.20006,-0.05456,
  -0.14417,-0.13247,0.47724,0.51613,0.05624,0.09432,0.07011,0.42434,-0.18685,-0.19264,-0.06492,-0.05411,0.27981,0.09673,0.02179,-0.24928,0.3547,-0.03417,0.31266,0.24072,
  0.09765,-0.08499,-0.08847,-0.00568,-0.09186,0.07658,0.02843,-0.11786,-0.11198,-0.03225,-0.06455,-0.07225,-1.29333,-1.48593,-0.40646,-0.14236,0.31626,-0.33492,-0.04886,-0.09002,
  0.20032,0.0625,-0.21673,-0.09927,0.37717,0.06377,-0.04336,0.03541,-0.03153,-0.1481,-0.02351,-0.04886,-0.06968,0.22219,0.02387,0.14614,-0.08583,0.13533,-0.20332,-0.08423,
  0.05996,0.16513,0.33882,-0.06218,-0.63816,0.1049,-0.11327,0.37093,0.151,0.15257,0.00394,-0.1837,-0.05054,0.10524,0.12308,0.60018,0.20721,0.12258,-0.00066,0.09111,
  0.45947,-0.06075,0.24353,0.08069,-0.15798,-0.02431,0.15961,0.19137,0.23127,-0.01495,0.06063,-0.01872,-0.06358,0.23797,0.43779,0.28265,-0.09801,0.20446,0.02931,-0.04791,
  -0.58924,-0.1926,0.21167,-0.05573,-0.33869,0.27612,0.04997,-0.17485,0.04902,0.00422,-0.01157,0.06611,0.02832,0.01977,-0.07982,-0.23221,0.07563,-0.27862,-0.04839,-0.11388,
  -0.02448,0.1262,-0.25878,-0.12174,0.21026,0.11474,0.36166,-0.0576,0.05903,0.12054,-0.06488,-0.02523,0.45774,0.55221,-0.23217,0.03978,-0.00272,-0.45314,-0.17437,-0.17338,
  0.47986,-0.29242,0.05906,0.06603,0.28601,0.53241,0.01062,-0.12352,0.03873,0.04701,0.11733,0.07444,0.27881,-0.18636,0.21053,0.08068,-0.31356,0.09093,-0.04019,-0.33917,
  0.42279,0.07483,-0.01262,-0.01172,0.3115,-0.00569,-0.15461,0.09529,-0.12901,0.18221,0.0829,0.16443,-0.10381,0.0552,0.22668,0.09722,-0.01187,0.48796,0.13238,0.03472,
  -0.08059,0.61563,0.35868,-0.00635,0.79646,-0.03297,-0.08849,0.73991,-0.04623,-0.14519,-0.19255,-0.16082,-0.01958,0.32328,-0.01337,0.0232,0.22855,-0.20757,0.27587,0.14085,
  -0.02457,0.04915,0.14419,0.26461,-0.52435,-0.18763,0.30461,0.21075,0.03422,0.02706,0.13998,0.057,-0.18914,0.18595,0.07526,0.05179,0.09144,0.17787,0.02263,0.09859,
  -0.14458,-0.40208,-0.02588,-0.387,0.02348,-0.10988,0.06962,-0.27859,-0.21825,-0.11182,-0.05316,0.14782,-0.21218,-0.05314,-0.03693,-0.02394,0.03063,-0.22118,-0.0559,-0.4637,
  -0.1843,-0.28495,0.05521,0.26311,-0.18951,0.04678,0.11889,0.11879,0.01673,0.07961,0.04946,0.19845,-0.03342,-0.10295,0.06956,-0.00845,-0.00891,-0.05829,0.22099,0.12789
]);

const b1 = new Float32Array([
  -0.02838,0.04595,0.03429,0.2565,0.02787,-0.02397,0.15374,0.09389,-0.13629,0.08657,0.22488,0.25819,0.06799,0.11842,0.00993,-0.10186,0.12195,0.02673,
  0.26958,-0.0483,0.01107,0.15818,0.09237,0.01873,-0.01359,0.12409,0.01778,0.02558,0.02592,0.29581,0.07644,0.24434,0.2857,-0.01089,-0.1469,-0.10202
]);

const W2 = new Float32Array([
  -0.06041,0.05579,-0.13422,0.0728,0.1861,-0.22372,-0.29685,0.32036,-0.05896,-0.04802,0.13368,-0.59252,-0.41408,-0.06146,0.27112,-0.1665,0.00656,-0.07907,
  0.04947,0.12528,0.07876,-0.03911,0.55759,0.04455,-0.82214,0.26659,0.41184,0.26006,-0.33775,-0.07725,-0.0556,0.34977,0.05168,-0.05843,0.27833,-0.02068,
  -0.36317,0.25587,-0.23048,-0.04941,-0.11891,0.08339,-0.29128,-0.12471,0.05557,-0.14109,-0.3614,-0.00505,0.41916,-0.04641,0.16907,0.05937,0.00617,-0.17927,
  -0.20604,0.18888,-0.44712,-0.05735,-0.06236,0.17646,0.12603,0.04319,0.18246,0.04913,-0.14393,-0.25861,-0.149,-0.03255,-0.15288,0.21686,0.02518,0.26987,
  -0.20576,0.22888,-0.31534,-0.15868,0.03997,0.50213,-0.12998,-0.40444,0.13334,-0.39943,-0.22067,0.17837,-0.10558,0.31816,-0.01932,0.05552,-0.00312,0.03677,
  -0.03884,-0.13692,0.02784,-0.38031,0.20839,-0.28174,0.6973,-0.49404,-0.0881,-0.40842,-0.13502,0.08047,-0.19693,-0.17152,-0.40595,-0.27315,0.14172,-0.04668,
  -0.12779,-0.0457,-0.29115,0.15143,0.12022,-0.17085,0.01334,-0.03783,-0.24613,0.16855,-0.20015,-0.15583,0.12032,-0.23353,0.15637,-0.22731,0.22803,-0.12079,
  0.26429,0.01358,-0.09271,-0.05774,0.31318,0.20497,-0.6741,-0.30968,0.20761,-0.04262,0.23765,-0.1021,0.01625,0.11214,0.27561,-0.06527,0.18222,0.18732,
  -0.42052,-0.11563,-0.12864,-0.01879,-0.27857,-0.12577,0.09524,0.13548,-0.0418,-0.27725,0.34688,-0.1224,-0.96288,-0.02167,-0.16717,0.00234,-0.01753,-0.46343,
  0.00766,-0.28137,-0.15148,0.26586,-0.08186,0.27702,-0.34233,0.02007,-0.39772,-0.10574,-0.43187,-0.01648,-0.19818,0.25626,0.31678,-0.05832,-0.17935,-0.23011,
  0.14015,-0.1352,0.18799,-0.31865,0.24661,0.00259,-0.21421,-0.2011,-0.13273,0.50306,-0.02347,-0.17923,0.10669,-0.12427,0.29953,0.06609,-0.38887,0.05136,
  0.23186,0.0707,-0.47588,-0.24239,0.07907,0.67307,0.21649,0.01152,0.23919,0.25633,-0.11093,0.33709,0.02549,-0.00626,-0.06302,-0.02187,0.06208,0.09557,
  -0.13121,0.26155,-0.53877,-0.10875,-0.07279,0.66803,-0.26224,0.08972,0.04394,-0.32061,0.43778,0.29805,0.35804,0.53209,0.33957,0.02267,-0.2133,-0.03281,
  0.20657,-0.29313,-0.01725,0.06035,-0.3582,0.19437,1.11672,-0.05526,-0.0257,0.24036,-0.07775,0.01666,0.09574,0.37627,0.01531,0.21383,-0.3346,0.04489,
  -0.01778,0.05017,-0.54943,0.09936,-0.005,0.13197,-0.27047,0.00614,0.19589,-0.11919,0.27825,-0.12105,0.07285,0.36297,-0.05848,-0.05777,0.13628,-0.2566,
  -0.09884,-0.28335,-0.38116,0.20512,-0.19987,0.22492,0.13546,0.00637,-0.15314,0.10761,-0.10682,0.26527,0.11773,0.19916,-0.2707,-0.09374,-0.52218,0.06402,
  -0.46608,-0.33232,-0.61693,0.18557,0.22114,-0.04132,0.03629,0.01916,-0.16304,-0.35147,0.36522,0.25773,0.0781,-0.0676,-0.56244,-0.05954,-0.03573,-0.48026,
  0.31901,0.10582,-0.33314,0.33901,-0.0663,-0.11156,-0.21992,0.11209,-0.24895,-0.07457,-0.02617,-0.11018,0.2171,0.15249,0.13849,-0.38342,-0.23937,-0.09819,
  0.26339,-0.13159,-0.69087,-0.26008,0.03141,0.09761,0.32724,-0.20265,-0.40279,0.17639,-0.05838,0.15893,-0.00733,0.10983,-0.15232,-0.08755,0.17906,-0.16819,
  0.03092,-0.13299,-0.138,-0.02696,-0.34181,0.0193,-0.16266,0.24837,-0.27854,-0.25235,0.20183,0.07041,-0.17143,-0.18147,-0.00968,0.16295,-0.1187,0.39938,
  -0.11621,0.46526,-0.24694,-0.08092,0.15598,0.13998,-0.04425,0.14883,0.27651,0.3679,-0.27431,-0.01699,0.05703,0.07635,0.14364,0.33817,-0.0694,-0.29376,
  0.0178,-0.05664,-0.47864,-0.17355,0.06875,-0.03917,0.1909,0.03081,0.31414,0.18209,0.07023,-0.08479,0.43359,-0.23819,-0.15505,-0.08597,-0.29764,0.19266,
  0.40602,-0.12836,0.47021,0.04244,-0.1889,-0.00656,0.20836,0.06851,0.29376,0.09926,-0.38374,-0.02629,-0.11087,0.01807,-0.03102,0.31936,0.31054,-0.09223,
  0.10417,-0.37812,0.1237,-0.14795,0.1837,0.44328,-0.23019,-0.01195,0.24977,0.065,0.00421,0.15313,0.07278,0.12848,0.19946,0.23577,0.30238,-0.23351,
  -0.09015,0.19774,-0.33015,0.15438,-0.01082,0.01755,0.16607,0.40148,-0.41213,0.06521,0.37546,-0.42404,0.03099,-0.11065,0.13043,0.02182,0.04387,-0.19487,
  0.35551,0.04155,-0.55463,0.0961,-0.01044,0.1015,-0.24977,0.38261,-0.10002,0.28624,-0.42337,0.40159,0.16738,0.35566,0.36674,-0.77295,-0.20483,-0.58913,
  0.13112,0.03892,0.27184,-0.09988,-0.22692,-0.34994,-0.1126,-0.22732,0.53568,-0.36114,-0.28376,0.08176,-0.00841,-0.14803,0.03211,-0.01291,-0.06449,0.15817,
  -0.20241,-0.03113,0.17421,0.0773,-0.1053,-0.06863,-0.01578,0.0614,-0.14423,-0.39772,-0.01673,-0.15205,0.12172,-0.15831,-0.15012,0.3016,0.44314,0.08835,
  0.12943,0.19787,-0.08637,-0.09087,-0.15729,0.32403,0.07584,0.07479,0.08419,-0.1828,-0.29332,-0.41741,0.10567,0.01015,-0.13051,0.12445,-0.2576,-0.21607,
  0.2714,-0.1102,0.3387,0.08086,0.16177,0.18313,-0.3042,-0.14067,0.18142,0.16124,0.25183,-0.43326,0.00035,-0.24529,-0.21885,0.21374,-0.01961,0.09291,
  0.00922,-0.27486,0.13731,0.20699,0.15681,-0.41325,0.13322,-0.10543,-0.28537,-0.15237,0.26104,0.25424,-0.17443,0.09103,0.03837,0.19972,0.14524,-0.00218,
  -0.02339,0.15102,-0.21184,-0.14074,0.36005,0.3052,-0.72676,0.08117,0.07411,0.03715,-0.41277,0.36316,-0.01664,-0.31188,0.15368,-0.13861,0.04988,0.37455,
  -0.26425,0.10783,-0.28272,0.3794,0.40715,-0.15296,-0.21296,-0.23801,-0.37795,0.00827,-0.04582,0.35592,0.38148,-0.02395,0.14733,-0.19933,0.07181,-0.09842,
  0.12283,0.23267,-0.35755,-0.38017,-0.19671,-0.18071,-0.68347,0.08865,0.18983,0.34672,0.39502,0.18065,0.11329,-0.07521,-0.02464,-0.0119,-0.34132,0.23009,
  -0.33378,-0.55436,0.09604,-0.05276,0.29438,-0.27796,0.06394,-0.18114,-0.39817,0.20232,0.02712,-0.17575,-0.26428,-0.10414,-0.18605,-0.23989,0.43481,-0.15187,
  -0.06522,0.31192,-0.06722,-0.21179,-0.04832,0.1172,-0.62184,-0.01823,0.03743,-0.3374,0.05052,0.31062,0.10264,-0.11427,0.10651,0.00817,0.00613,-0.05734,
  -0.26387,-0.08095,-0.56417,0.36049,-0.02036,0.11767,0.03359,-0.04959,-0.30921,-0.01447,0.44031,0.22774,-0.26009,0.22508,-0.13022,-0.04634,-0.21351,-0.29953,
  0.22768,0.04271,-0.17088,-0.05035,-0.19341,0.04427,-0.09954,0.0609,-0.09858,-0.24521,-0.22694,0.37211,0.1498,0.12214,0.28634,-0.26115,-0.17158,0.06949,
  -0.1481,-0.20628,-0.05332,0.02682,0.04019,-0.33366,-0.02921,-0.05923,-0.05118,-0.27833,-0.09905,-0.22073,0.25318,-0.28739,-0.19118,0.14138,0.13765,-0.29854,
  0.01202,0.41136,0.05477,0.13686,0.07603,-0.05322,-0.15606,-0.2772,-0.089,0.29602,0.21015,0.1765,-0.01917,-0.01484,0.08921,0.26995,0.24322,0.0862,
  -0.07947,0.24892,0.20838,-0.37169,0.11473,-0.09128,-0.18605,0.38072,0.26858,0.18612,0.01486,-0.26867,-0.58212,0.21848,-0.32629,0.2078,-0.06857,0.37135,
  0.20548,0.3955,-0.14171,0.05694,-0.32189,-0.01532,0.15917,-0.30367,-0.01216,-0.05302,-0.12773,-0.14907,-0.07005,-0.23241,0.20174,-0.09793,0.03302,0.04272,
  0.19811,0.25126,-0.20385,0.28985,0.14765,-1.07957,-0.2391,0.24373,0.45092,0.00654,-0.20852,0.20688,-0.10262,0.48962,-0.10459,-0.0013,0.14596,0.04779,
  -0.36855,-0.11278,-0.37975,-0.1077,-0.35664,0.07057,0.09612,-0.59869,0.04975,-0.05887,-0.11348,0.12815,0.08131,-0.08091,-0.12289,-0.15043,0.02071,0.12316,
  0.30495,0.1276,0.02001,-0.23344,-0.04472,0.43101,0.07862,0.10022,0.39376,0.14702,-0.13248,-0.08266,-0.01454,0.22697,0.30196,0.02989,-0.1023,0.06723,
  0.08811,-0.21275,-0.30387,0.0833,-0.41212,-0.16515,0.61951,0.29686,0.39786,0.16201,-0.19191,-0.01107,0.0565,0.51964,0.35213,0.0672,-0.1399,0.06291,
  0.00846,-0.02491,0.06876,0.17746,-0.30076,-0.24308,-0.31955,-0.07927,0.31179,0.08554,-0.4097,0.36726,0.07575,0.23342,0.29742,-0.14157,0.23995,0.0715,
  -0.06197,-0.16713,-0.66638,-0.06007,-0.20323,0.15253,-0.01332,-0.338,0.27743,-0.43602,-0.05249,0.0702,-0.2772,-0.11313,-0.00167,-0.01813,-0.33004,-0.11401
]);

const b2 = new Float32Array([
  -0.04795,-0.10568,-0.05683,0.06784,0.20993,-0.0486,0.11347,0.1851,0.16852,0.04007,-0.09214,-0.15735,0.21578,-0.13502,-0.06883,0.05684,0.04368,0.04033,0.25162,-0.07993,-0.03634,-0.09795,0.00405,0.0137
]);

const W3 = new Float32Array([
  -0.20419,0.24859,0.08131,0.2972,-0.5961,0.52774,0.18479,-0.09858,-0.46947,0.08223,0.56786,-0.01776,-0.52038,0.12791,0.34014,-0.01656,0.69428,-0.06323,-0.489,0.03343,-0.38618,0.1879,-0.20042,0.62405,
  -0.15237,0.21105,-0.25572,-0.49108,0.00239,-0.01844,0.66398,0.19221,-0.09547,0.03875,0.19517,-0.08828,-0.10557,0.11403,0.07336,-0.30794,-0.3164,-0.72355,0.02544,-0.31579,0.50465,0.28083,0.63929,-0.15834,
  0.52789,0.22074,0.35041,-0.28119,-0.01576,0.10044,-0.01441,0.31625,-0.04879,-0.79027,0.13306,-0.04088,0.16563,0.27335,0.40488,-0.23145,-0.01565,-0.05107,-0.3531,0.27034,0.08136,-0.04124,0.11487,-0.11398,
  0.18218,0.2331,0.51099,0.50159,-0.09344,0.34253,-0.12753,-0.5796,-0.57381,0.41367,0.16599,0.57839,-0.51385,0.43765,0.59196,0.30674,-0.28738,0.01179,-0.65578,0.09727,0.53455,0.21124,0.39793,0.17435
]);

const b3 = new Float32Array([-0.12104, -0.03364, -0.12427, -0.20487]);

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

function sigmoid(x) {
  const c = x < -20 ? -20 : x > 20 ? 20 : x;
  return 1 / (1 + Math.exp(-c));
}

function normVec(dx, dy) {
  const l = Math.hypot(dx, dy);
  if (l < 1e-7) return { x: 1, y: 0 };
  return { x: dx / l, y: dy / l };
}

function signedArea(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % pts.length];
    a += p.x * q.y - q.x * p.y;
  }
  return a * 0.5;
}

function segmentsProperlyCross(a1, a2, b1Pt, b2Pt) {
  const d1x = a2.x - a1.x, d1y = a2.y - a1.y;
  const d2x = b2Pt.x - b1Pt.x, d2y = b2Pt.y - b1Pt.y;
  const denom = d1x * d2y - d1y * d2x;
  if (Math.abs(denom) < 1e-7) return false;
  const dx = b1Pt.x - a1.x, dy = b1Pt.y - a1.y;
  const t = (dx * d2y - dy * d2x) / denom;
  const u = (dx * d1y - dy * d1x) / denom;
  return t > 0.01 && t < 0.99 && u > 0.01 && u < 0.99;
}

/**
 * Evaluates the 1,744-parameter Object Connection Neuron.
 */
export function evaluateObjectConnectionNeuron(features) {
  for (let i = 0; i < IN; i++) {
    const v = features[i];
    _x[i] = Number.isFinite(v) ? clamp(v, 0, 1) : 0;
  }

  for (let i = 0; i < H1; i++) {
    let s = b1[i];
    const row = i * IN;
    for (let j = 0; j < IN; j++) s += W1[row + j] * _x[j];
    _a1[i] = gelu(s);
  }

  for (let i = 0; i < H2; i++) {
    let s = b2[i];
    const row = i * H1;
    for (let j = 0; j < H1; j++) s += W2[row + j] * _a1[j];
    _a2[i] = silu(s);
  }

  for (let i = 0; i < OUT; i++) {
    let s = b3[i];
    const row = i * H2;
    for (let j = 0; j < H2; j++) s += W3[row + j] * _a2[j];
    _out[i] = sigmoid(s);
  }

  return {
    connectionScore: _out[0],
    curvePreference: _out[1],
    handleTension: 0.15 + _out[2] * 0.37,
    bridgeConfidence: _out[3],
  };
}

/**
 * Extracts world-space connectable vertices, outward normals, tangents, and closed polygons
 * from any shape or path object.
 */
export function extractObjectConnectGeometry(obj) {
  if (!obj || (obj.kind !== 'path' && obj.kind !== 'shape')) {
    return { obj, vertices: [], closedPolys: [], centroid: { x: 0, y: 0 } };
  }

  const subs = obj.kind === 'path'
    ? getResolvedSubpaths(obj)
    : [{ id: 'shape', ...shapeToAnchors(obj) }];

  const vertices = [];
  const closedPolys = [];
  let sumX = 0, sumY = 0, totalCount = 0;

  subs.forEach((sp, subIdx) => {
    const anchors = sp.anchors || [];
    const n = anchors.length;
    if (n < 2) return;
    const closed = Boolean(sp.closed);

    const worldPoly = [];
    const segCount = closed ? n : n - 1;
    for (let s = 0; s < segCount; s++) {
      const a = anchors[s];
      const b = anchors[(s + 1) % n];
      const p0 = localToWorld(obj, a);
      const p3 = localToWorld(obj, b);
      if (a.outHandle || b.inHandle) {
        const p1 = a.outHandle ? localToWorld(obj, a.outHandle) : p0;
        const p2 = b.inHandle ? localToWorld(obj, b.inHandle) : p3;
        for (let k = 0; k < 10; k++) {
          worldPoly.push(evalCubicBezier(p0, p1, p2, p3, k / 10));
        }
      } else {
        worldPoly.push(p0);
      }
    }
    if (!closed && n > 0) {
      worldPoly.push(localToWorld(obj, anchors[n - 1]));
    }
    if (closed && worldPoly.length >= 3) {
      closedPolys.push(worldPoly);
    }

    const area = closed && worldPoly.length >= 3 ? signedArea(worldPoly) : 1;
    const ccw = area >= 0;

    for (let i = 0; i < n; i++) {
      const a = anchors[i];
      const pos = localToWorld(obj, a);
      sumX += pos.x;
      sumY += pos.y;
      totalCount++;

      const prevIdx = i > 0 ? i - 1 : closed ? n - 1 : -1;
      const nextIdx = i < n - 1 ? i + 1 : closed ? 0 : -1;

      const prevRef = prevIdx >= 0
        ? (a.inHandle ? localToWorld(obj, a.inHandle) : localToWorld(obj, anchors[prevIdx]))
        : null;
      const nextRef = nextIdx >= 0
        ? (a.outHandle ? localToWorld(obj, a.outHandle) : localToWorld(obj, anchors[nextIdx]))
        : null;

      const inDir = prevRef ? normVec(pos.x - prevRef.x, pos.y - prevRef.y) : null;
      const outDir = nextRef ? normVec(nextRef.x - pos.x, nextRef.y - pos.y) : null;

      let nX = 0, nY = 0;
      if (outDir) {
        nX += ccw ? outDir.y : -outDir.y;
        nY += ccw ? -outDir.x : outDir.x;
      }
      if (inDir) {
        nX += ccw ? inDir.y : -inDir.y;
        nY += ccw ? -inDir.x : inDir.x;
      }
      let outNormal = normVec(nX, nY);
      if (closed && worldPoly.length >= 3) {
        const testPt = { x: pos.x + outNormal.x * 2.5, y: pos.y + outNormal.y * 2.5 };
        if (pointInPolygon(testPt, worldPoly)) {
          outNormal = { x: -outNormal.x, y: -outNormal.y };
        }
      }

      const isEndpoint = !closed && (i === 0 || i === n - 1);
      let cornerSharpness = 0.7;
      if (isEndpoint) {
        cornerSharpness = 0.96;
      } else if (inDir && outDir) {
        const dotIO = clamp(inDir.x * outDir.x + inDir.y * outDir.y, -1, 1);
        cornerSharpness = clamp((1 - dotIO) * 0.5, 0.05, 1);
      }

      const flowTangent = isEndpoint
        ? (i === 0 ? (inDir || (outDir ? { x: -outDir.x, y: -outDir.y } : outNormal)) : (inDir || outNormal))
        : outNormal;

      vertices.push({
        id: a.id || (obj.id + ':' + subIdx + ':' + i),
        objId: obj.id,
        subIdx,
        vtxIdx: i,
        x: pos.x,
        y: pos.y,
        isEndpoint,
        isCurved: Boolean(a.inHandle || a.outHandle),
        outNormal,
        flowTangent,
        inDir,
        outDir,
        cornerSharpness,
        tNorm: i / Math.max(1, n),
      });
    }
  });

  const centroid = totalCount > 0
    ? { x: sumX / totalCount, y: sumY / totalCount }
    : { x: obj.transform.x + obj.transform.width * 0.5, y: obj.transform.y + obj.transform.height * 0.5 };

  return { obj, vertices, closedPolys, centroid };
}

function measureSegmentExteriorClearance(pA, pB, polysA, polysB) {
  let clearA = 1;
  let clearB = 1;
  let hitsA = 0;
  let hitsB = 0;
  const samples = 7;

  if (polysA && polysA.length > 0) {
    for (let s = 1; s <= samples; s++) {
      const t = (s / (samples + 1)) * 0.92 + 0.04;
      const pt = lerpVec(pA, pB, t);
      if (polysA.some((poly) => pointInPolygon(pt, poly))) hitsA++;
    }
    clearA = 1 - hitsA / samples;
  }

  if (polysB && polysB.length > 0) {
    for (let s = 1; s <= samples; s++) {
      const t = (s / (samples + 1)) * 0.92 + 0.04;
      const pt = lerpVec(pA, pB, t);
      if (polysB.some((poly) => pointInPolygon(pt, poly))) hitsB++;
    }
    clearB = 1 - hitsB / samples;
  }

  const crossesAnyInterior = hitsA >= 2 || hitsB >= 2 ? 1 : 0;
  return { clearA, clearB, crossesAnyInterior };
}

/**
 * Evaluates all vertex pairs between two pre-extracted object geometries using the
 * 1,744-parameter Object Connection Neuron.
 */
export function scoreVertexPairsBetweenObjects(geomA, geomB) {
  const vertsA = geomA.vertices;
  const vertsB = geomB.vertices;
  if (!vertsA.length || !vertsB.length) return [];

  let maxPairDist = 1;
  for (const va of vertsA) {
    for (const vb of vertsB) {
      const d = dist(va, vb);
      if (d > maxPairDist) maxPairDist = d;
    }
  }

  const centroidDist = Math.max(1, dist(geomA.centroid, geomB.centroid));
  const cDir = normVec(geomB.centroid.x - geomA.centroid.x, geomB.centroid.y - geomA.centroid.y);
  const candidates = [];

  for (const va of vertsA) {
    const dirCtoA = normVec(va.x - geomA.centroid.x, va.y - geomA.centroid.y);
    const cAlignA = clamp((dirCtoA.x * cDir.x + dirCtoA.y * cDir.y + 1) * 0.5, 0, 1);

    for (const vb of vertsB) {
      const d = dist(va, vb);
      if (d < 0.5) continue;

      const dirAB = normVec(vb.x - va.x, vb.y - va.y);
      const dirCtoB = normVec(vb.x - geomB.centroid.x, vb.y - geomB.centroid.y);
      const cAlignB = clamp((-(dirCtoB.x * cDir.x + dirCtoB.y * cDir.y) + 1) * 0.5, 0, 1);

      const { clearA, clearB, crossesAnyInterior } = measureSegmentExteriorClearance(
        va,
        vb,
        geomA.closedPolys,
        geomB.closedPolys
      );

      const outAlignA = clamp((va.outNormal.x * dirAB.x + va.outNormal.y * dirAB.y + 1) * 0.5, 0, 1);
      const outAlignB = clamp((-(vb.outNormal.x * dirAB.x + vb.outNormal.y * dirAB.y) + 1) * 0.5, 0, 1);
      const normalSym = clamp((-(va.outNormal.x * vb.outNormal.x + va.outNormal.y * vb.outNormal.y) + 1) * 0.5, 0, 1);

      const tanA = Math.abs(va.flowTangent.x * dirAB.x + va.flowTangent.y * dirAB.y);
      const tanB = Math.abs(vb.flowTangent.x * dirAB.x + vb.flowTangent.y * dirAB.y);
      const tanCont = (tanA + tanB) * 0.5;

      const axisAlign = Math.max(Math.abs(dirAB.x), Math.abs(dirAB.y));
      const axialDelta = clamp(1 - Math.min(Math.abs(vb.x - va.x), Math.abs(vb.y - va.y)) / Math.max(d, 1), 0, 1);
      const curvedPair = 0.5 * ((va.isCurved ? 1 : 0) + (vb.isCurved ? 1 : 0));
      const neighborQual = crossesAnyInterior ? 0.15 : 0.5 * (clearA + clearB);
      const perimBal = 1 - clamp(Math.abs(va.tNorm - vb.tNorm), 0, 1);

      const nn = evaluateObjectConnectionNeuron([
        clamp(d / maxPairDist, 0, 1),
        clamp(d / centroidDist, 0, 2) * 0.5,
        clearA,
        clearB,
        crossesAnyInterior,
        outAlignA,
        outAlignB,
        normalSym,
        cAlignA,
        cAlignB,
        va.isEndpoint ? 1 : 0,
        vb.isEndpoint ? 1 : 0,
        va.cornerSharpness,
        vb.cornerSharpness,
        tanCont,
        axisAlign,
        axialDelta,
        curvedPair,
        neighborQual,
        perimBal,
      ]);

      candidates.push({
        vA: va,
        vB: vb,
        dist: d,
        dirAB,
        clearA,
        clearB,
        crossesAnyInterior,
        ...nn,
      });
    }
  }

  candidates.sort((a, b) => b.connectionScore - a.connectionScore);
  return candidates;
}

function buildSmoothBezierHandles(vA, vB, handleTension, d) {
  const dirAB = normVec(vB.x - vA.x, vB.y - vA.y);
  let depA = vA.isEndpoint ? vA.flowTangent : vA.outNormal;
  if (depA.x * dirAB.x + depA.y * dirAB.y < 0.05) {
    depA = normVec(depA.x + dirAB.x * 1.4, depA.y + dirAB.y * 1.4);
  }
  let depB = vB.isEndpoint ? vB.flowTangent : vB.outNormal;
  if (depB.x * (-dirAB.x) + depB.y * (-dirAB.y) < 0.05) {
    depB = normVec(depB.x - dirAB.x * 1.4, depB.y - dirAB.y * 1.4);
  }
  const hLen = Math.max(4, d * clamp(handleTension, 0.15, 0.5));
  return {
    outHandleA: { x: vA.x + depA.x * hLen, y: vA.y + depA.y * hLen },
    inHandleB: { x: vB.x + depB.x * hLen, y: vB.y + depB.y * hLen },
  };
}

/**
 * Computes an optimal MST / chain ordering across 2+ objects and plans neural vertex connections.
 * modes: 'single' | 'double' | 'smooth' | 'auto'
 */
export function planObjectVertexConnections(doc, objIds, options = {}) {
  const { mode = 'single' } = options;
  if (!doc || !Array.isArray(objIds) || objIds.length < 2) return [];

  const validObjs = objIds
    .map((id) => doc.objects[id])
    .filter((o) => o && (o.kind === 'shape' || o.kind === 'path') && o.visible !== false);
  if (validObjs.length < 2) return [];

  const geoms = validObjs.map((o) => extractObjectConnectGeometry(o));

  const edges = [];
  if (geoms.length === 2) {
    edges.push([geoms[0], geoms[1]]);
  } else {
    const visited = new Set([0]);
    while (visited.size < geoms.length) {
      let bestI = -1, bestJ = -1, bestD = Infinity;
      for (const i of visited) {
        for (let j = 0; j < geoms.length; j++) {
          if (visited.has(j)) continue;
          const d = dist(geoms[i].centroid, geoms[j].centroid);
          if (d < bestD) {
            bestD = d;
            bestI = i;
            bestJ = j;
          }
        }
      }
      if (bestJ < 0) break;
      visited.add(bestJ);
      edges.push([geoms[bestI], geoms[bestJ]]);
    }
  }

  const planned = [];
  for (const [gA, gB] of edges) {
    const scored = scoreVertexPairsBetweenObjects(gA, gB);
    if (scored.length === 0) continue;
    const primary = scored[0];
    const useCurved = mode === 'smooth' || (mode === 'auto' && primary.curvePreference >= 0.56);
    const handles = useCurved ? buildSmoothBezierHandles(primary.vA, primary.vB, primary.handleTension, primary.dist) : null;

    planned.push({
      objAId: gA.obj.id,
      objBId: gB.obj.id,
      candidate: primary,
      curved: useCurved,
      handles,
    });

    if (mode === 'double') {
      const second = scored.find((c) => {
        if (c.vA.id === primary.vA.id || c.vB.id === primary.vB.id) return false;
        if (c.crossesAnyInterior) return false;
        if (segmentsProperlyCross(primary.vA, primary.vB, c.vA, c.vB)) return false;
        return dist(c.vA, primary.vA) > 2 && dist(c.vB, primary.vB) > 2;
      });
      if (second) {
        planned.push({
          objAId: gA.obj.id,
          objBId: gB.obj.id,
          candidate: second,
          curved: false,
          handles: null,
        });
      }
    }
  }

  return planned;
}

function buildConnectorStyleFromObject(refObj) {
  const strokeEnabled = refObj?.stroke && refObj.stroke.type !== 'none' && (refObj.stroke.width || 0) > 0;
  const fillEnabled = refObj?.fill && refObj.fill.type !== 'none';
  const strokeColor = strokeEnabled
    ? refObj.stroke.color || '#A78BFA'
    : fillEnabled && typeof refObj.fill.color === 'string'
    ? refObj.fill.color
    : '#A78BFA';
  const strokeWidth = strokeEnabled ? Math.max(1.5, Number(refObj.stroke.width) || 3) : 3;
  return { strokeColor, strokeWidth };
}

/**
 * Executes the neural vertex connection in the document, creating crisp segment or smooth
 * Bezier bridge paths (or merging objects cleanly into a connected path).
 */
export function connectObjectsWithVertexSegments(doc, objIds, options = {}) {
  const { mode = 'single' } = options;
  if (!doc || !Array.isArray(objIds) || objIds.length < 2) {
    return { nextDoc: doc, createdIds: [], mergedId: null, connections: [] };
  }

  const next = cloneDeep(doc);
  const validObjs = objIds
    .map((id) => next.objects[id])
    .filter((o) => o && (o.kind === 'shape' || o.kind === 'path') && o.visible !== false);
  if (validObjs.length < 2) {
    return { nextDoc: doc, createdIds: [], mergedId: null, connections: [] };
  }

  const refObj = validObjs[0];
  const targetLayer = next.layers.find((l) => l.objectIds?.includes(refObj.id)) || next.layers.find((l) => l.id === next.activeLayerId) || next.layers[0];
  const { strokeColor, strokeWidth } = buildConnectorStyleFromObject(refObj);

  if (mode === 'merge') {
    const plan = planObjectVertexConnections(next, validObjs.map((o) => o.id), { mode: 'single' });
    const subpaths = [];
    validObjs.forEach((o) => {
      const subs = o.kind === 'path' ? getResolvedSubpaths(o) : [{ id: createId('sub'), ...shapeToAnchors(o) }];
      subs.forEach((sp) => {
        subpaths.push({
          id: sp.id || createId('sub'),
          closed: Boolean(sp.closed),
          anchors: sp.anchors.map((a) => {
            const p = localToWorld(o, a);
            const inH = a.inHandle ? localToWorld(o, a.inHandle) : null;
            const outH = a.outHandle ? localToWorld(o, a.outHandle) : null;
            return {
              id: a.id || createId('vtx'),
              x: p.x,
              y: p.y,
              inHandle: inH,
              outHandle: outH,
              type: a.type || (inH || outH ? 'cusp' : 'corner'),
            };
          }),
        });
      });
    });

    plan.forEach((conn) => {
      const { vA, vB } = conn.candidate;
      subpaths.push({
        id: createId('sub'),
        closed: false,
        anchors: [
          { id: createId('vtx'), x: vA.x, y: vA.y, inHandle: null, outHandle: null, type: 'corner' },
          { id: createId('vtx'), x: vB.x, y: vB.y, inHandle: null, outHandle: null, type: 'corner' },
        ],
      });
    });

    const base = createPathObject(
      subpaths[0].anchors,
      subpaths[0].closed,
      refObj.artboardId || next.activeArtboardId,
      targetLayer?.id || next.activeLayerId,
      (refObj.name || 'Objeto') + ' Conectado'
    );
    const mergedObj = normalizePathObjectWorld(applySubpathsToObject(base, subpaths));
    mergedObj.fill = cloneDeep(refObj.fill || createDefaultFill(strokeColor, 'none'));
    mergedObj.stroke = cloneDeep(refObj.stroke || createDefaultStroke(strokeColor, strokeWidth));
    if (mergedObj.stroke.type === 'none') {
      mergedObj.stroke = createDefaultStroke(strokeColor, strokeWidth);
    }

    validObjs.forEach((o) => {
      delete next.objects[o.id];
      next.layers.forEach((l) => {
        l.objectIds = l.objectIds.filter((id) => id !== o.id);
      });
    });
    next.objects[mergedObj.id] = mergedObj;
    if (targetLayer) targetLayer.objectIds.push(mergedObj.id);
    return { nextDoc: next, createdIds: [mergedObj.id], mergedId: mergedObj.id, connections: plan };
  }

  const plan = planObjectVertexConnections(next, validObjs.map((o) => o.id), { mode });
  if (plan.length === 0) {
    return { nextDoc: doc, createdIds: [], mergedId: null, connections: [] };
  }

  const createdIds = [];
  plan.forEach((conn, idx) => {
    const { vA, vB } = conn.candidate;
    const anchors = [
      {
        id: createId('vtx'),
        x: vA.x,
        y: vA.y,
        inHandle: null,
        outHandle: conn.handles ? { x: conn.handles.outHandleA.x, y: conn.handles.outHandleA.y } : null,
        type: conn.handles ? 'cusp' : 'corner',
      },
      {
        id: createId('vtx'),
        x: vB.x,
        y: vB.y,
        inHandle: conn.handles ? { x: conn.handles.inHandleB.x, y: conn.handles.inHandleB.y } : null,
        outHandle: null,
        type: conn.handles ? 'cusp' : 'corner',
      },
    ];
    const segLabel = conn.curved
      ? 'Curva Neural ' + (idx + 1)
      : 'Conexão Vértices ' + (idx + 1);
    const segObj = normalizePathObjectWorld(
      createPathObject(anchors, false, refObj.artboardId || next.activeArtboardId, targetLayer?.id || next.activeLayerId, segLabel)
    );
    segObj.fill = createDefaultFill(strokeColor, 'none');
    segObj.stroke = createDefaultStroke(strokeColor, strokeWidth);
    segObj.stroke.lineCap = 'round';
    segObj.stroke.lineJoin = 'round';

    next.objects[segObj.id] = segObj;
    if (targetLayer) targetLayer.objectIds.push(segObj.id);
    createdIds.push(segObj.id);
  });

  return { nextDoc: next, createdIds, mergedId: null, connections: plan };
}

const _penConnectDocCache = new WeakMap();

function getCachedConnectGeom(doc, obj) {
  let map = _penConnectDocCache.get(doc);
  if (!map) {
    map = new Map();
    _penConnectDocCache.set(doc, map);
  }
  let entry = map.get(obj.id);
  if (!entry) {
    const geom = extractObjectConnectGeometry(obj);
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const v of geom.vertices) {
      if (v.x < minX) minX = v.x;
      if (v.y < minY) minY = v.y;
      if (v.x > maxX) maxX = v.x;
      if (v.y > maxY) maxY = v.y;
    }
    entry = { geom, minX, minY, maxX, maxY };
    map.set(obj.id, entry);
  }
  return entry;
}

/**
 * Live Pen / SegmentPen assistant: when starting a stroke on a vertex of Object A and hovering
 * near another Object B, uses the Object Connection Neuron to snap onto the highest-scoring
 * vertex on Object B and recommend smooth/straight bridging geometry.
 */
export function findLivePenVertexConnectionTarget(doc, startPtWorld, cursorWorld, maxRadiusWorld, options = {}) {
  const { startObjId = null } = options;
  if (!doc || !doc.objects || !startPtWorld || !cursorWorld) return null;

  let objA = startObjId ? doc.objects[startObjId] : null;
  let geomA = objA ? getCachedConnectGeom(doc, objA).geom : null;
  let startVertex = null;
  const vtxTol = Math.max(4, maxRadiusWorld * 0.65);

  if (geomA) {
    let bestD = Infinity;
    for (const v of geomA.vertices) {
      const d = dist(v, startPtWorld);
      if (d <= vtxTol && d < bestD) {
        bestD = d;
        startVertex = v;
      }
    }
  } else {
    let bestD = Infinity;
    for (const o of Object.values(doc.objects)) {
      if (!o || !o.visible || (o.kind !== 'shape' && o.kind !== 'path')) continue;
      const entry = getCachedConnectGeom(doc, o);
      if (
        startPtWorld.x < entry.minX - vtxTol ||
        startPtWorld.x > entry.maxX + vtxTol ||
        startPtWorld.y < entry.minY - vtxTol ||
        startPtWorld.y > entry.maxY + vtxTol
      ) {
        continue;
      }
      for (const v of entry.geom.vertices) {
        const d = dist(v, startPtWorld);
        if (d <= vtxTol && d < bestD) {
          bestD = d;
          objA = o;
          geomA = entry.geom;
          startVertex = v;
        }
      }
    }
  }

  if (!objA || !geomA || !startVertex) return null;

  let bestTarget = null;
  for (const objB of Object.values(doc.objects)) {
    if (!objB || objB.id === objA.id || !objB.visible) continue;
    if (objB.kind !== 'shape' && objB.kind !== 'path') continue;

    const entryB = getCachedConnectGeom(doc, objB);
    if (
      cursorWorld.x < entryB.minX - maxRadiusWorld ||
      cursorWorld.x > entryB.maxX + maxRadiusWorld ||
      cursorWorld.y < entryB.minY - maxRadiusWorld ||
      cursorWorld.y > entryB.maxY + maxRadiusWorld
    ) {
      continue;
    }
    const geomB = entryB.geom;
    const nearbyB = geomB.vertices.filter((vb) => dist(vb, cursorWorld) <= maxRadiusWorld);
    if (nearbyB.length === 0) continue;

    const filteredGeomA = { ...geomA, vertices: [startVertex] };
    const filteredGeomB = { ...geomB, vertices: nearbyB };
    const pairs = scoreVertexPairsBetweenObjects(filteredGeomA, filteredGeomB);
    if (pairs.length === 0) continue;

    const top = pairs[0];
    const cursorProximity = 1 - clamp(dist(top.vB, cursorWorld) / maxRadiusWorld, 0, 1);
    const combinedScore = top.connectionScore * 0.65 + cursorProximity * 0.35;
    if (!bestTarget || combinedScore > bestTarget.combinedScore) {
      bestTarget = {
        combinedScore,
        objAId: objA.id,
        objBId: objB.id,
        vA: top.vA,
        vB: top.vB,
        pt: { x: top.vB.x, y: top.vB.y },
        connectionScore: top.connectionScore,
        curvePreference: top.curvePreference,
        handleTension: top.handleTension,
        handles: top.curvePreference >= 0.56 ? buildSmoothBezierHandles(top.vA, top.vB, top.handleTension, top.dist) : null,
      };
    }
  }

  return bestTarget;
}
