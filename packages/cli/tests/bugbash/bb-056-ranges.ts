// BB-056: the declared ranges both tests read, by what they say about Forma 3.2.

/** Can only resolve to 3.1 or lower. */
export const ONLY_3_1 = ['3.1.0', '=3.1.4', 'v3.1.0', '~3.1.0', '~3.1', '3.1.x', '3.1.X', '3.1.*', '3.1', '>=3.1.0 <3.2.0', '>=3.1.0 <=3.1.99', '>3.0.9 <3.2', '3.1.0 - 3.1.9', '3.1 - 3.1', '~3.1.0 || ~3.0.0', '<3.2.0', '^3.1.0 <3.2.0-0'];
export const ADMITS_3_2 = ['^3.1.0', '^3.2.0', '~3.2', '~3.2.0', '3.2.0', '=3.2.0', '3.2.x', '3.x', '3', '*', 'x', '', '>=3.1.0', '>=3.1.0 <4', '3.1.0 - 3.2.0', '3.1 - 3.2', '~3.1.0 || ~3.2.0', '>3.1.9', '<=3.2.0', '^3'];
export const NOT_A_RANGE = ['latest', 'next', 'workspace:*', 'file:../core', 'github:getforma-dev/forma', 'git+https://example.invalid/forma.git', 'npm:@other/core@3.1.0', 'https://example.invalid/core.tgz'];
