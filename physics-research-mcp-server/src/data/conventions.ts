/**
 * Physics notation/sign-convention reference data.
 *
 * Ported from GPD's convention-lock system (src/gpd/core/conventions.py and
 * src/gpd/mcp/servers/conventions_server.py). This is the static reference
 * data only — the 18 canonical convention fields physicists most often need
 * to pin down at the start of a calculation, standard preset values for
 * each, short aliases, and recommended defaults for 14 physics subfields.
 */

export const CONVENTION_LABELS: Record<string, string> = {
  metric_signature: "Metric signature",
  fourier_convention: "Fourier convention",
  natural_units: "Natural units",
  gauge_choice: "Gauge choice",
  regularization_scheme: "Regularization scheme",
  renormalization_scheme: "Renormalization scheme",
  coordinate_system: "Coordinate system",
  spin_basis: "Spin basis",
  state_normalization: "State normalization",
  coupling_convention: "Coupling convention",
  index_positioning: "Index positioning",
  time_ordering: "Time ordering",
  commutation_convention: "Commutation convention",
  levi_civita_sign: "Levi-Civita sign",
  generator_normalization: "Generator normalization",
  covariant_derivative_sign: "Covariant derivative sign",
  gamma_matrix_convention: "Gamma matrix convention",
  creation_annihilation_order: "Creation/annihilation order",
};

export const KNOWN_CONVENTIONS: string[] = Object.keys(CONVENTION_LABELS);

/** Recommended preset spellings. Not the full physics-language vocabulary — a starting menu. */
export const CONVENTION_OPTIONS: Record<string, string[]> = {
  metric_signature: ["(+,-,-,-)", "(-,+,+,+)", "Euclidean (+,+,+,+)", "mostly-minus", "mostly-plus", "euclidean"],
  fourier_convention: ["physics", "math", "symmetric", "QFT"],
  natural_units: ["natural", "SI", "CGS", "lattice"],
  gauge_choice: ["Coulomb", "Lorenz", "axial", "Feynman", "light-cone"],
  regularization_scheme: ["dim-reg", "cutoff", "lattice", "zeta", "PV"],
  renormalization_scheme: ["MS-bar", "on-shell", "MOM", "lattice"],
  coordinate_system: ["Cartesian", "spherical", "cylindrical", "light-cone"],
  spin_basis: ["Dirac", "Weyl", "Majorana"],
  state_normalization: ["relativistic", "non-relativistic", "box"],
  coupling_convention: ["g", "g^2", "g^2/(4pi)", "alpha=g^2/(4pi)"],
  index_positioning: ["Einstein", "explicit"],
  time_ordering: ["time-ordered", "anti-time-ordered", "path-ordered"],
  commutation_convention: ["canonical", "anti-canonical"],
  levi_civita_sign: ["+1", "-1"],
  generator_normalization: ["delta/2", "delta"],
  covariant_derivative_sign: ["D=d-igA", "D=d+igA"],
  gamma_matrix_convention: ["Dirac", "Weyl", "Majorana"],
  creation_annihilation_order: ["normal", "anti-normal", "Weyl"],
};

/** Short physicist-friendly aliases -> canonical field name. */
export const KEY_ALIASES: Record<string, string> = {
  metric: "metric_signature",
  fourier: "fourier_convention",
  units: "natural_units",
  gauge: "gauge_choice",
  regularization: "regularization_scheme",
  renorm: "renormalization_scheme",
  renormalization: "renormalization_scheme",
  coordinates: "coordinate_system",
  spin: "spin_basis",
  normalization: "state_normalization",
  coupling: "coupling_convention",
  index: "index_positioning",
  ordering: "time_ordering",
  commutator: "commutation_convention",
};

/** Notation variants that mean the same canonical value. */
export const VALUE_ALIASES: Record<string, Record<string, string>> = {
  metric_signature: {
    "(+,-,-,-)": "mostly-minus",
    "+---": "mostly-minus",
    mostly_minus: "mostly-minus",
    "(-,+,+,+)": "mostly-plus",
    "-+++": "mostly-plus",
    mostly_plus: "mostly-plus",
    "(+,+,+,+)": "euclidean",
    "Euclidean (+,+,+,+)": "euclidean",
    "++++": "euclidean",
  },
};

/** Recommended default conventions per physics subfield — a sane starting lock. */
export const SUBFIELD_DEFAULTS: Record<string, Record<string, string>> = {
  qft: {
    natural_units: "natural",
    metric_signature: "mostly-minus",
    fourier_convention: "physics",
    index_positioning: "Einstein",
    state_normalization: "relativistic",
    levi_civita_sign: "+1",
    generator_normalization: "delta/2",
    creation_annihilation_order: "normal",
  },
  condensed_matter: {
    natural_units: "natural",
    metric_signature: "euclidean",
    fourier_convention: "physics",
    state_normalization: "non-relativistic",
    creation_annihilation_order: "normal",
  },
  stat_mech: {
    natural_units: "natural",
    fourier_convention: "physics",
    state_normalization: "non-relativistic",
  },
  gr_cosmology: {
    natural_units: "natural",
    metric_signature: "mostly-plus",
    fourier_convention: "physics",
    index_positioning: "Einstein",
    coordinate_system: "spherical",
  },
  amo: {
    natural_units: "SI",
    state_normalization: "non-relativistic",
    coordinate_system: "spherical",
  },
  nuclear_particle: {
    natural_units: "natural",
    metric_signature: "mostly-minus",
    fourier_convention: "physics",
    state_normalization: "relativistic",
    levi_civita_sign: "+1",
  },
  astrophysics: {
    natural_units: "CGS",
    coordinate_system: "spherical",
  },
  mathematical_physics: {
    natural_units: "natural",
    index_positioning: "Einstein",
  },
  algebraic_qft: {
    natural_units: "natural",
    metric_signature: "mostly-minus",
    fourier_convention: "physics",
    index_positioning: "Einstein",
    state_normalization: "relativistic",
  },
  string_field_theory: {
    natural_units: "natural",
    fourier_convention: "physics",
    index_positioning: "Einstein",
    creation_annihilation_order: "normal",
  },
  quantum_info: {
    natural_units: "natural",
    state_normalization: "non-relativistic",
  },
  soft_matter: {
    natural_units: "SI",
    coordinate_system: "Cartesian",
  },
  fluid_plasma: {
    natural_units: "CGS",
    coordinate_system: "Cartesian",
  },
  classical_mechanics: {
    natural_units: "SI",
    coordinate_system: "Cartesian",
  },
};

export type SubfieldDomain = keyof typeof SUBFIELD_DEFAULTS;
export const SUBFIELD_DOMAINS = Object.keys(SUBFIELD_DEFAULTS) as SubfieldDomain[];
