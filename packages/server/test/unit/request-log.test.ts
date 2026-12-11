import { describe, expect, it } from 'vitest';
import { requestForLog } from '../../src/http/request-log';

/** The request log (docs/design/observability.md#logs): no secret of a link or a token reaches it. */
describe('requestForLog', () => {
  const projectId = 'prj_01m9j92gsd6qaegt';
  const fake = (url: string) =>
    ({
      method: 'GET',
      url,
      headers: { host: 'studio.example.com' },
      ip: '203.0.113.7',
      socket: { remotePort: 51234 },
    }) as unknown as Parameters<typeof requestForLog>[0];

  it('keeps the method, host and caller, and the project and id of a public or review link, without the secret', () => {
    expect(
      requestForLog(
        fake(`/api/links/${projectId}.lnk_01m9jabcdefghjkm.${'x'.repeat(43)}/scene-1-shot-1-take-1.mp4`),
      ),
    ).toEqual({
      method: 'GET',
      url: `/api/links/${projectId}.lnk_01m9jabcdefghjkm.…/scene-1-shot-1-take-1.mp4`,
      host: 'studio.example.com',
      remoteAddress: '203.0.113.7',
      remotePort: 51234,
    });
    expect(requestForLog(fake(`/api/review/${projectId}.rev_01m9jabcdefghjkm.${'y'.repeat(43)}`)).url).toBe(
      `/api/review/${projectId}.rev_01m9jabcdefghjkm.…`,
    );
    expect(
      requestForLog(fake(`/api/projects/${projectId}/media/media/takes/a.mp4?token=rdo_secret`)).url,
    ).toBe(`/api/projects/${projectId}/media/media/takes/a.mp4?token=…`);
  });
});
