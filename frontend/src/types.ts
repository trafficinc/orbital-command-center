export type Satellite = {
  satellite_id: string;
  name: string;
  group: string;
  element_epoch: string;
  inclination_deg: number;
  period_minutes: number;
  source_ids?: string[];
  object_type?: string;
  purposes?: string[];
  classification_conflict?: boolean;
  classification_sources?: { satellite_id: string; object_type: string; purposes: string[];
    source: { name: string; url: string }; classified_at: string }[];
};

export type SnapshotObject = {
  satellite_id: string;
  ecef_km: number[][];
  offsets_seconds?: number[];
  error_budget_km?: number;
  sampled_max_error_km?: number;
  minimum_interval_seconds?: number;
  maximum_interval_seconds?: number;
};

export type Snapshot = {
  revision: string;
  start_utc: string;
  end_utc: string;
  objects: SnapshotObject[];
  errors: { satellite_id: string; error: string }[];
  sun_ecef: number[] | null;
  frame: 'ITRS';
  units: 'km';
  adaptive?: boolean;
  horizon_seconds?: number;
  selected_satellite_id?: string | null;
  sun_samples?: { offsets_seconds: number[]; directions_ecef: number[][] } | null;
};

export type ExactReading = {
  satellite_id: string;
  revision: string;
  timestamp: string;
  measurement: 'sgp4';
  frame: 'ITRS';
  units: { position: 'km'; angle: 'deg'; speed: 'km/s' };
  latitude_deg: number;
  longitude_deg: number;
  altitude_km: number;
  speed_km_s: number;
  speed_frame: 'GCRS';
  ecef_km: number[];
  sunlit: boolean | null;
  element_epoch: string;
  element_age_days: number;
  stale: boolean;
  source: string;
  observer: { latitude_deg: number; longitude_deg: number; elevation_m: number;
    elevation_deg: number; azimuth_deg: number; range_km: number; sun_altitude_deg: number | null } | null;
};

export type Track = { satellite_id: string; revision: string; ecef_km: number[][]; timestamps: string[]; sunlit: boolean[] | null };
export type Observer = { lat: number; lon: number; name: string; elevation_m?: number };
export type Preferences = { grid: boolean; lighting: boolean; trail: boolean; quality: string;
  relief?: boolean; geography?: boolean; coverage?: boolean; nightGroundClarity?: number; offlineDetail?: boolean;
  countryBorders?: boolean; countryNames?: boolean; coastlines?: boolean; cityNames?: boolean; mapContrast?: number; satelliteClustering?: boolean };
export type CatalogStatus = {
  update_mode?: 'manual' | 'auto';
  mode: string;
  offline: boolean;
  updating: boolean;
  last_error: string | null;
  revision: string;
  count: number;
  catalog_revision: string;
  recommended_time: string;
  server_time: string;
  next_refresh_utc: string | null;
  groups: { id: string; name: string; color: string; fetched_at: string; origin: string }[];
  sources: { id: string; name: string; color: string; provider: string; group: string; bundle_file: string; enabled: boolean }[];
  bundle?: { enabled: boolean; token: string | null; updating: boolean; last_error: string | null;
    updated_at: string | null; downloaded_at: string; downloads: Record<string, string>; revision: string | null };
};

export type CatalogFilterState = {
  sources: string[]; object_types: string[]; purposes: string[];
  inclination_min: string; inclination_max: string; period_min: string; period_max: string; max_age_days: string;
  sort: string; direction: string;
};
export type CatalogPage = { revision: string; catalog_revision: string; as_of: string; total: number;
  matching: number; offset: number; next_cursor: string | null; satellites: Satellite[] };
export type CatalogDisplay = Omit<CatalogPage, 'next_cursor'> & { displayed: number; truncated: boolean };
export type SkySample = {
  timestamp: string;
  elevation_deg: number;
  azimuth_deg: number;
  sunlit: boolean | null;
  observer_dark: boolean | null;
  potentially_visible: boolean | null;
};
export type PassInterval = {
  start_utc: string;
  end_utc: string;
  duration_seconds: number;
  start_direction: string;
  end_direction: string;
  start_azimuth_deg: number;
  end_azimuth_deg: number;
  best_moment: { timestamp: string; elevation_deg: number; azimuth_deg: number; range_km: number };
  sky_path: SkySample[];
};
export type ViewingWindow = PassInterval & { start_reasons: string[]; end_reasons: string[] };
export type VisibilityMode = 'geometric' | 'potentially_visible';
export type Pass = PassInterval & {
  rise_utc: string;
  set_utc: string;
  clipped_start: boolean;
  clipped_end: boolean;
  peaks: { timestamp: string; elevation_deg: number }[];
  viewing_windows: ViewingWindow[];
  visibility_status: 'full' | 'partial' | 'none' | 'not_evaluated';
  rejection_reasons: string[];
};
export type Forecast = {
  satellite_id: string;
  revision: string;
  passes: Pass[];
  stale: boolean;
  start_utc: string;
  end_utc: string;
  visibility_mode: VisibilityMode;
  visibility_evaluated: boolean;
  sun_max_altitude_deg: number;
  minimum_elevation_deg: number;
  observer: { latitude_deg: number; longitude_deg: number; elevation_m: number };
  geometric_pass_count: number;
  excluded_pass_count: number;
  exclusion_summary: Record<string, number>;
  viewing_window_count: number;
  element_epoch: string;
  brightness_evaluated: boolean;
  weather_evaluated: boolean;
  element_age_days: number;
  maximum_element_age_days: number;
};
