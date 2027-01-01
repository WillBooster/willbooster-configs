import { afterAll, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { z } from 'zod';

const dependenciesSchema = z.record(z.string(), z.string()).default({});
const manifestSchema = z.looseObject({
  dependencies: dependenciesSchema,
  exports: z.unknown().optional(),
  files: z.array(z.string()).default([]),
  main: z.string().optional(),
  name: z.string(),
  peerDependencies: dependenciesSchema,
  private: z.boolean().optional(),
  types: z.string().optional(),
});
const npmPackSchema = z.tuple([z.object({ filename: z.string() })]);
const eslintResultsSchema = z.array(
  z.object({
    filePath: z.string(),
    messages: z.array(z.object({ fatal: z.boolean().optional(), ruleId: z.string().nullable(), severity: z.number() })),
  })
);

const babelConfigFiles = [
  'babel.config.cjs',
  'babel.corejs.config.cjs',
  'babel.corejs.react.config.cjs',
  'babel.react.config.cjs',
];

const packagesDirPath = path.resolve(import.meta.dirname, '../../packages');
const publicPackages = fs
  .readdirSync(packagesDirPath)
  .map((dirName) => path.join(packagesDirPath, dirName))
  .filter((dirPath) => fs.existsSync(path.join(dirPath, 'package.json')))
  .map((dirPath) => ({ dirPath, manifest: readManifest(dirPath) }))
  .filter(({ manifest }) => !manifest.private)
  .map(({ dirPath, manifest }) => ({ ...manifest, dirPath }));

// Outside the repository, a package finds only the dependencies it declares.
const tempDirPath = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'published-packages-')));
afterAll(() => {
  fs.rmSync(tempDirPath, { force: true, recursive: true });
});

test.each(publicPackages)(
  'the packed $name can be used',
  async (publicPackage) => {
    const projectDirPath = path.join(tempDirPath, path.basename(publicPackage.dirPath));
    const packedDirPath = await install(publicPackage, projectDirPath);
    const packedFiles = fs.readdirSync(packedDirPath, { recursive: true, encoding: 'utf8' });

    const { exports, files, main, types } = publicPackage;
    const entryPoints = [main, types, ...listStrings(exports)].filter((entryPoint) => entryPoint !== undefined);
    for (const pattern of [...files, ...entryPoints]) {
      const glob = new Bun.Glob(path.normalize(pattern));
      expect(
        packedFiles.filter((file) => glob.match(file)),
        `${pattern} of ${publicPackage.name}`
      ).not.toBeEmpty();
    }

    if (publicPackage.name === '@willbooster/babel-configs') {
      for (const file of babelConfigFiles) await expectBabelToTransform(path.join(packedDirPath, file), projectDirPath);
    }

    for (const file of packedFiles) {
      if (/^(?!.*\.d\.[cm]?ts$).*\.[cm]?[jt]s$/u.test(file)) {
        expect(await import(path.join(packedDirPath, file))).toBeDefined();
      } else if (file.endsWith('.json')) {
        expect(JSON.parse(fs.readFileSync(path.join(packedDirPath, file), 'utf8'))).toBeObject();
      }
    }

    if (files.includes('eslint.config.js')) await expectEslintToReportMistake(publicPackage, projectDirPath);
  },
  60_000
);

/** Unpacks the package into a project that has only the dependencies the package declares. */
async function install(
  { dependencies, dirPath, name, peerDependencies }: (typeof publicPackages)[number],
  projectDirPath: string
): Promise<string> {
  const packedDirPath = path.join(projectDirPath, 'node_modules', name);
  fs.mkdirSync(packedDirPath, { recursive: true });
  const declaredDependencies = Object.keys({ ...dependencies, ...peerDependencies });
  // The sample project for a React config uses React itself.
  if (declaredDependencies.includes('eslint-plugin-react-hooks')) declaredDependencies.push('react');
  for (const dependency of declaredDependencies) {
    const installedDirPath = [dirPath, path.resolve(packagesDirPath, '..')]
      .map((baseDirPath) => path.join(baseDirPath, 'node_modules', dependency))
      .find((candidatePath) => fs.existsSync(candidatePath));
    if (!installedDirPath) continue;
    const linkPath = path.join(projectDirPath, 'node_modules', dependency);
    fs.mkdirSync(path.dirname(linkPath), { recursive: true });
    fs.symlinkSync(fs.realpathSync(installedDirPath), linkPath);
  }

  const output = await Bun.$`npm pack --ignore-scripts --json --pack-destination ${projectDirPath}`.cwd(dirPath).json();
  const [{ filename }] = npmPackSchema.parse(output);
  await Bun.$`tar -xzf ${path.join(projectDirPath, filename)} --strip-components 1`.cwd(packedDirPath);
  return packedDirPath;
}

/** In a process of its own, because the configs change the object that they share. */
async function expectBabelToTransform(configPath: string, projectDirPath: string): Promise<void> {
  const script = `
    const { transformSync } = require('@babel/core');
    const { code } = transformSync('const value: number = 1_000; console.log(value);', {
      babelrc: false, configFile: process.argv[1], envName: 'production', filename: 'input.ts',
    });
    console.log(code);`;
  const { stderr, stdout } = await Bun.$`node -e ${script} ${configPath}`.cwd(projectDirPath).nothrow().quiet();
  expect(stdout.toString(), stderr.toString()).toMatch(/^(?:const|var) value = (?:1_?000|1000);$/mu);
}

async function expectEslintToReportMistake(
  { name, peerDependencies }: (typeof publicPackages)[number],
  projectDirPath: string
): Promise<void> {
  const extension = peerDependencies['typescript-eslint'] ? 'ts' : 'js';
  fs.mkdirSync(path.join(projectDirPath, 'src'));
  const files = {
    '.gitignore': 'node_modules\n',
    'eslint.config.js': `export { default } from '${name}';\n`,
    'package.json': '{ "type": "module" }',
    'tsconfig.json': '{ "compilerOptions": { "module": "NodeNext", "strict": true }, "include": ["src"] }',
    [`src/right.${extension}`]: "export { used } from './wrong.js';\n",
    [`src/wrong.${extension}`]: 'const unused = 1;\nexport const used = 1;\n',
    ...(peerDependencies['eslint-plugin-react-hooks'] && {
      'src/rightEffect.jsx': `import { useEffect } from 'react';

export function Effect({ onLoad }) {
  useEffect(() => {
    load();
  });
  function load() {
    onLoad();
  }
  return <p>a</p>;
}
`,
      'src/wrongMutation.jsx': `export function Mutation({ item }) {
  item.value = 1;
  return <p>{item.value}</p>;
}
`,
    }),
    ...(peerDependencies['@next/eslint-plugin-next'] && {
      'src/wrongImage.jsx': 'export function Image() {\n  return <img alt="" src="/a.png" />;\n}\n',
    }),
  };
  for (const [file, content] of Object.entries(files)) fs.writeFileSync(path.join(projectDirPath, file), content);

  const { stderr, stdout } = await Bun.$`node node_modules/eslint/bin/eslint.js --format json src`
    .cwd(projectDirPath)
    .nothrow()
    .quiet();
  expect(stdout.toString(), stderr.toString()).not.toBeEmpty();
  const results = eslintResultsSchema.parse(JSON.parse(stdout.toString()));
  const findings = Object.fromEntries(
    results.map(({ filePath, messages }) => [
      path.parse(filePath).name,
      messages.map(({ ruleId, severity }) => `${severity === 2 ? 'error' : 'warning'} ${ruleId}`),
    ])
  );
  expect(findings).toEqual({
    right: [],
    wrong: ['warning unused-imports/no-unused-vars'],
    ...('src/wrongMutation.jsx' in files && {
      rightEffect: [],
      wrongMutation: [`error ${name.replace('@willbooster/eslint-config', 'willbooster')}/react-immutability`],
    }),
    ...('src/wrongImage.jsx' in files && { wrongImage: ['warning @next/next/no-img-element'] }),
  });
}

function readManifest(dirPath: string): z.infer<typeof manifestSchema> {
  const content = fs.readFileSync(path.join(dirPath, 'package.json'), 'utf8');
  return manifestSchema.parse(JSON.parse(content));
}

function listStrings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  return value && typeof value === 'object' ? Object.values(value).flatMap((child) => listStrings(child)) : [];
}
