export const MAP_PROVIDER = Symbol('MAP_PROVIDER');

export interface BasemapRenderMetadata {
  providerName: 'google_maps' | 'abstract_mock';
  supportsBasemapDisplay: boolean;
  /**
   * Pricing is NEVER derived from map provider distance or routes API (FR-MAP-009).
   */
  pricingAuthority: 'BACKEND_FIXED_ROUTES';
}

export interface MapProviderInterface {
  getBasemapMetadata(): BasemapRenderMetadata;
}

export class DefaultMapProvider implements MapProviderInterface {
  getBasemapMetadata(): BasemapRenderMetadata {
    return {
      providerName: 'google_maps',
      supportsBasemapDisplay: true,
      pricingAuthority: 'BACKEND_FIXED_ROUTES',
    };
  }
}
