// DOC-24 (bug bash round 8, H2.2): verify full starts the app's server in the
// app root, as `cargo run` does, also when it is run in admin/; recipes/testing
// said only that it "starts the server", and an agent took it to run in admin/.

import { describe, expect, it } from 'vitest';
import { recipeText } from '../recipe-code.js';

describe('DOC-24: recipes/testing says where verify starts the server', () => {
  it('the line that says verify starts the server names the app root', () => {
    const line = recipeText('testing').split('\n').find((l) => l.includes('starts the server')) ?? '';
    expect(line).toContain('app root');
  });
});
