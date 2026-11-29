import { expect, test } from '@playwright/test';
import { Api } from './support/api';

// docs/design/character-consistency.md, R2: an update changes only the identity fields it names. The cast view saves
// one field at a time, so editing the hair must leave the build and the face as they were.
test('editing one identity field in the cast view keeps the others', async ({ page, request }) => {
  const api = new Api(request);
  const pid = await api.storyProject('Identity e2e');
  const mira = await api.call<{ id: string }>('POST', `/projects/${pid}/characters`, {
    name: 'Mira',
    identity: { build: 'tall and wiry', face: 'a narrow face with a long nose', hair: 'short black hair' },
  });

  await page.goto(`/p/${pid}/cast`);
  const hair = page.getByLabel('Mira Hair');
  await expect(hair).toHaveValue('short black hair');
  await hair.fill('a long grey braid');
  await hair.press('Enter');
  await expect
    .poll(
      async () =>
        (await api.call<any>('GET', `/projects/${pid}/state`)).docs.characters[mira.id].identity.hair,
    )
    .toBe('a long grey braid');
  const identity = (await api.call<any>('GET', `/projects/${pid}/state`)).docs.characters[mira.id].identity;
  expect(identity).toMatchObject({ build: 'tall and wiry', face: 'a narrow face with a long nose' });

  await page.reload();
  await expect(page.getByLabel('Mira Hair')).toHaveValue('a long grey braid');
  await expect(page.getByLabel('Mira Build')).toHaveValue('tall and wiry');
  await expect(page.getByLabel('Mira Face')).toHaveValue('a narrow face with a long nose');
});
