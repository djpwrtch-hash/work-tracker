import { describe, expect, it } from 'vitest';
import { ActivityLogsService } from './activity-logs.service.js';
import { createUser } from '../../test/helpers.js';

describe('ActivityLogsService', () => {
  it('accepts name-based entity ids longer than 36 chars', async () => {
    const user = await createUser();
    const entityId = 'Regulatory - Case 146 of 2025 (TSl-KPO)';
    expect(entityId.length).toBeGreaterThan(36);

    const log = await ActivityLogsService.create(user.id, 'update_team', 'team', entityId, { summary: `Updated team ${entityId}` });

    expect(log.entityId).toBe(entityId);
  });

  it('truncates oversized entity ids instead of failing the insert', async () => {
    const user = await createUser();
    const entityId = 'x'.repeat(300);

    const log = await ActivityLogsService.create(user.id, 'update_team', 'team', entityId, { summary: 'Updated team' });

    expect(log.entityId).toBe('x'.repeat(255));
  });
});
