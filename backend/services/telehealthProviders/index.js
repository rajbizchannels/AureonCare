// Stored tokens and secrets are sealed at rest (utils/secretBox); provider classes get them opened.
const { openRow } = require('../../utils/secretBox');
const ZoomService = require('./zoomService');
const GoogleMeetService = require('./googleMeetService');
const WebexService = require('./webexService');
const TeamsService = require('./teamsService');

/**
 * Telehealth Provider Manager
 * Manages different telehealth provider integrations
 */

// `id` may be a plain variable name or a resolver. Teams shares the platform's Azure app
// registration, whose client id also has to be readable by the browser, so it resolves
// through utils/oauthClientIds rather than naming one variable — otherwise Teams and
// sign-in could end up on different app registrations.
const { microsoftClientId } = require('../../utils/oauthClientIds');

const ENV_CREDENTIALS = {
  zoom:             { id: 'AC_ZM_CID',  secret: 'AC_ZM_CSK' },
  google_meet:      { id: 'AC_GM_CID',  secret: 'AC_GM_CSK' },
  webex:            { id: 'AC_WBX_CID', secret: 'AC_WBX_CSK' },
  microsoft_teams:  { id: microsoftClientId, secret: 'AC_MS_CSK' },
};

/** An entry is either an env var name or a function that returns the value. */
const readCred = (entry) =>
  typeof entry === 'function' ? entry() : process.env[entry];

class TelehealthProviderManager {
  constructor(pool) {
    this.pool = pool;
    this.providers = {
      zoom: null,
      google_meet: null,
      webex: null,
      microsoft_teams: null
    };
  }

  /**
   * Get provider configuration from database
   */
  async getProviderConfig(providerType) {
    try {
      const result = await this.pool.query(
        'SELECT * FROM telehealth_provider_settings WHERE provider_type = $1 AND is_enabled = true',
        [providerType]
      );

      if (result.rows.length === 0) {
        return null;
      }

      return openRow('telehealth_provider_settings', result.rows[0]);
    } catch (error) {
      console.error(`Error getting ${providerType} config:`, error);
      return null;
    }
  }

  /**
   * Get all enabled providers
   */
  async getEnabledProviders() {
    try {
      const result = await this.pool.query(
        'SELECT * FROM telehealth_provider_settings WHERE is_enabled = true ORDER BY id'
      );
      return result.rows.map((r) => openRow('telehealth_provider_settings', r));
    } catch (error) {
      console.error('Error getting enabled providers:', error);
      return [];
    }
  }

  /**
   * Get the active/default provider
   */
  async getActiveProvider() {
    try {
      const result = await this.pool.query(
        'SELECT * FROM telehealth_provider_settings WHERE is_enabled = true ORDER BY id LIMIT 1'
      );

      if (result.rows.length === 0) {
        return { provider_type: 'none', is_enabled: false };
      }

      return openRow('telehealth_provider_settings', result.rows[0]);
    } catch (error) {
      console.error('Error getting active provider:', error);
      return { provider_type: 'none', is_enabled: false };
    }
  }

  /**
   * Resolve provider for a patient: use patient preference if the preferred
   * provider is enabled, otherwise fall back to the default enabled provider.
   */
  async resolveProviderForPatient(patientId) {
    const enabled = await this.getEnabledProviders();
    if (enabled.length === 0) {
      return null;
    }

    // If only one provider enabled, always use it regardless of preference
    if (enabled.length === 1) {
      return enabled[0].provider_type;
    }

    // Multiple providers enabled — check patient preference
    if (patientId) {
      try {
        const result = await this.pool.query(
          'SELECT telehealth_preference FROM patients WHERE id = $1',
          [patientId]
        );
        const pref = result.rows[0]?.telehealth_preference;
        if (pref && enabled.some(p => p.provider_type === pref)) {
          return pref;
        }
      } catch (e) {
        console.error('Error reading patient telehealth preference:', e.message);
      }
    }

    // Fallback: first enabled provider
    return enabled[0].provider_type;
  }

  /**
   * Initialize a provider service
   */
  async initializeProvider(providerType) {
    const config = await this.getProviderConfig(providerType);

    if (!config) {
      throw new Error(`Provider ${providerType} is not configured or not enabled`);
    }

    // Merge env var credentials so services can refresh tokens even when the
    // DB row has NULL client_id / client_secret.
    const envCreds = ENV_CREDENTIALS[providerType];
    if (envCreds) {
      const envClientId = readCred(envCreds.id);
      if (!config.client_id && envClientId) {
        config.client_id = envClientId;
      }
      if (!config.client_secret && process.env[envCreds.secret]) {
        config.client_secret = process.env[envCreds.secret];
      }
    }

    switch (providerType) {
      case 'zoom':
        this.providers.zoom = new ZoomService(config, this.pool);
        return this.providers.zoom;

      case 'google_meet':
        this.providers.google_meet = new GoogleMeetService(config, this.pool);
        return this.providers.google_meet;

      case 'webex':
        this.providers.webex = new WebexService(config, this.pool);
        return this.providers.webex;

      case 'microsoft_teams':
        this.providers.microsoft_teams = new TeamsService(config, this.pool);
        return this.providers.microsoft_teams;

      default:
        throw new Error(`Unknown provider type: ${providerType}`);
    }
  }

  /**
   * Get or initialize a provider
   */
  async getProvider(providerType) {
    if (!this.providers[providerType]) {
      return await this.initializeProvider(providerType);
    }
    return this.providers[providerType];
  }

  /**
   * Validate that a provider has the required credentials configured
   */
  validateProviderCredentials(providerType, config) {
    switch (providerType) {
      case 'zoom': {
        const hasJwt = config.api_key && config.api_secret;
        const hasOAuth = config.client_id && config.client_secret;
        // On an installed server, Zoom connected through AureonCare Connect has no secret here.
        const viaConnect = config.settings && config.settings.via === 'connect' && config.access_token;
        if (!hasJwt && !hasOAuth && !viaConnect) {
          throw new Error(
            'Zoom is enabled but API credentials are not configured. ' +
            'Please add your Zoom API Key & Secret (or Client ID & Secret) in Admin Panel > Telehealth Settings.'
          );
        }
        break;
      }
      case 'google_meet':
        if (!config.client_id || !config.client_secret) {
          throw new Error(
            'Google Meet is enabled but API credentials are not configured. ' +
            'Please add your Google Client ID & Secret in Admin Panel > Telehealth Settings.'
          );
        }
        break;
      case 'webex':
        if (!config.client_id || !config.client_secret) {
          if (!config.api_key) {
            throw new Error(
              'Webex is enabled but credentials are not configured. ' +
              'Please connect Webex in Admin Panel > Telehealth Settings.'
            );
          }
        }
        break;
      case 'microsoft_teams':
        // An installed server's Microsoft sign-in app is a public client without a secret.
        if (!config.client_id || (!config.client_secret && !require('../nativeOAuth').publicClient('microsoft_teams'))) {
          throw new Error(
            'Microsoft Teams is enabled but credentials are not configured. ' +
            'Please connect Teams in Admin Panel > Telehealth Settings.'
          );
        }
        break;
    }
  }

  /**
   * Create a meeting using the specified or default provider
   */
  async createMeeting(sessionData, providerType = null) {
    // If no provider specified, use the active one
    if (!providerType) {
      const activeProvider = await this.getActiveProvider();
      if (!activeProvider.is_enabled) {
        // No provider enabled - return clear error
        throw new Error(
          'No telehealth provider is enabled. ' +
          'Please enable and configure Zoom, Google Meet, Teams, or Webex in Admin Panel > Telehealth Settings.'
        );
      }
      providerType = activeProvider.provider_type;
    }

    // Validate credentials before attempting to create the meeting
    const config = await this.getProviderConfig(providerType);
    if (config) {
      this.validateProviderCredentials(providerType, config);
    }

    try {
      const provider = await this.getProvider(providerType);
      return await provider.createMeeting(sessionData);
    } catch (error) {
      console.error('Error creating telehealth meeting:', error);
      throw error;
    }
  }

  /**
   * Get meeting details
   */
  async getMeeting(meetingId, providerType) {
    try {
      if (!providerType || providerType === 'none' || providerType === 'aureoncare') {
        throw new Error('This appointment has no video meeting from a connected provider.');
      }

      const provider = await this.getProvider(providerType);
      return await provider.getMeeting(meetingId);
    } catch (error) {
      console.error('Error getting meeting details:', error);
      throw error;
    }
  }

  /**
   * Update meeting
   */
  async updateMeeting(meetingId, updates, providerType) {
    try {
      if (!providerType || providerType === 'none' || providerType === 'aureoncare') {
        throw new Error('This appointment has no video meeting from a connected provider.');
      }

      const provider = await this.getProvider(providerType);
      return await provider.updateMeeting(meetingId, updates);
    } catch (error) {
      console.error('Error updating meeting:', error);
      throw error;
    }
  }

  /**
   * Delete meeting
   */
  async deleteMeeting(meetingId, providerType) {
    try {
      if (!providerType || providerType === 'none' || providerType === 'aureoncare') {
        throw new Error('This appointment has no video meeting from a connected provider.');
      }

      const provider = await this.getProvider(providerType);
      return await provider.deleteMeeting(meetingId);
    } catch (error) {
      console.error('Error deleting meeting:', error);
      throw error;
    }
  }
}

module.exports = TelehealthProviderManager;
