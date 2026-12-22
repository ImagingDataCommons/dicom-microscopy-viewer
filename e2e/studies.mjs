/**
 * Public IDC series the e2e suite opens, one per derived data type. Each
 * entry names the slide the derived series references. Several are shared
 * with Slim's e2e suite. If IDC retires one, find a replacement with
 * idc-index or a QIDO query on the proxy.
 */
export const IDC_PROXY =
  'https://proxy.imaging.datacommons.cancer.gov/current/viewer-only-no-downloads-see-tinyurl-dot-com-slash-3j3d9jyp/dicomWeb'

export const studies = {
  /** TCGA-READ TCGA-AF-2689: FRACTIONAL TIL map, one 705 x 251 frame */
  fractional: {
    study: '2.25.312916405820155829215771528638931942827',
    slide: '1.3.6.1.4.1.5962.99.1.2259090539.712983657.1638641663083.2.0',
    series: '1.2.826.0.1.3680043.10.511.3.44304577929953804027133272057932075',
  },
  /** TCGA-LUAD TCGA-55-8207: BINARY TIL map, one 82 x 76 frame */
  binary: {
    study: '2.25.62992225306345560076014492175754966026',
    slide: '1.3.6.1.4.1.5962.99.1.1069499334.1192011488.1637452071878.2.0',
    series: '1.2.826.0.1.3680043.10.511.3.83696154008696806253659241324786415',
  },
  /**
   * TCGA-READ TCGA-AF-2689: BINARY nuclei SEG, 6713 tiles of 256 x 256 over
   * five instances (a tiled pyramid, sparse at full resolution)
   */
  binaryTiled: {
    study: '2.25.312916405820155829215771528638931942827',
    slide: '1.3.6.1.4.1.5962.99.1.2259090539.712983657.1638641663083.2.0',
    series: '1.2.826.0.1.3680043.10.511.3.11534436557194942782874737859569974',
  },
  /**
   * BINARY TIL SEG of 162,825 tiles over five levels (151,512 at full
   * resolution), TILED_FULL
   */
  binaryLarge: {
    study: '2.25.228589557819333797113701560950447208808',
    slide: '1.3.6.1.4.1.5962.99.1.1335957473.1255486841.1637718530017.2.0',
    series: '1.2.826.0.1.3680043.10.511.3.28817889263561437346681438218322646',
  },
  /** TCGA-GBM TCGA-06-0130: float parametric map, one 54 x 59 frame */
  parametricMap: {
    study: '2.25.169142599340531625361659178384453215494',
    slide: '1.3.6.1.4.1.5962.99.1.1127304153.1690914100.1637509876697.2.0',
    series: '1.2.826.0.1.3680043.10.511.3.75366725734262349592517155782982171',
  },
  /** Bone marrow WSI pediatric leukemia: 5 groups of rectangles */
  boneMarrow: {
    study: '1.2.826.0.1.3680043.8.498.68164890741340078452950522749989442436',
    slide: '1.2.826.0.1.3680043.8.498.65708534701626417653583841901622551890',
    series: '1.2.826.0.1.3680043.10.511.3.32704286069299586301112252202253953',
  },
  /** TCGA-READ TCGA-AF-2689: 507,871 nuclei polygons in one group */
  nucleiAnn: {
    study: '2.25.312916405820155829215771528638931942827',
    slide: '1.3.6.1.4.1.5962.99.1.2259090539.712983657.1638641663083.2.0',
    series: '1.2.826.0.1.3680043.10.511.3.65930042075829390210508226259517515',
  },
  /**
   * RMS-Mutation-Prediction RMS2203: the slide the synthetic LABELMAP
   * (e2e/labelmap.mjs) is served into
   */
  labelmap: {
    study: '2.25.266314239954879564284639768519696615904',
    slide: '1.3.6.1.4.1.5962.99.1.3501356587.1328342165.1687128569387.4.0',
  },
}
