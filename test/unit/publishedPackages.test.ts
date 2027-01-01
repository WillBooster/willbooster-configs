import { afterAll, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';

import { z } from 'zod';

const manifestSchema = z.looseObject({
  exports: z.unknown().optional(),
  files: z.array(z.string()),
  main: z.string().optional(),
  name: z.string(),
  peerDependencies: z.record(z.string(), z.string()).optional(),
  private: z.boolean().optional(),
  types: z.string().optional(),
});
const npmPackSchema = z.tuple([z.object({ filename: z.string() })]);
const eslintResultsSchema = z.array(
  z.object({
    filePath: z.string(),
    messages: z.array(z.object({ fatal: z.boolean().optional(), ruleId: z.string().nullable() })),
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
  .map(({ dirPath, manifest }) => ({ ...manifest, dirPath, tempDirPath: path.join(dirPath, '.tmp/published') }));

afterAll(() => {
  for (const { tempDirPath } of publicPackages) fs.rmSync(tempDirPath, { force: true, recursive: true });
});

test.each(publicPackages)(
  'the packed $name can be used',
  async (publicPackage) => {
    const packedDirPath = await pack(publicPackage);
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

    // Their `files` entry is a pattern, which still matches when one of them is missing.
    if (publicPackage.name === '@willbooster/babel-configs') {
      expect(packedFiles).toEqual(expect.arrayContaining(babelConfigFiles));
    }

    for (const file of packedFiles) {
      if (/^(?!.*\.d\.[cm]?ts$).*\.[cm]?[jt]s$/u.test(file)) {
        expect(await import(path.join(packedDirPath, file))).toBeDefined();
      } else if (file.endsWith('.json')) {
        expect(JSON.parse(fs.readFileSync(path.join(packedDirPath, file), 'utf8'))).toBeObject();
      }
    }

    if (publicPackage.peerDependencies?.eslint) await expectEslintToReportMistake(publicPackage, packedDirPath);
  },
  60_000
);

/** Unpacks into the package's directory, from where the packed files find the installed peer dependencies. */
async function pack({ dirPath, tempDirPath }: (typeof publicPackages)[number]): Promise<string> {
  fs.rmSync(tempDirPath, { force: true, recursive: true });
  fs.mkdirSync(tempDirPath, { recursive: true });
  const output = await Bun.$`npm pack --ignore-scripts --json --pack-destination ${tempDirPath}`.cwd(dirPath).json();
  const [{ filename }] = npmPackSchema.parse(output);
  await Bun.$`tar -xzf ${filename}`.cwd(tempDirPath);
  return path.join(tempDirPath, 'package');
}

async function expectEslintToReportMistake(
  { dirPath, peerDependencies, tempDirPath }: (typeof publicPackages)[number],
  packedDirPath: string
): Promise<void> {
  const extension = peerDependencies?.['typescript-eslint'] ? 'ts' : 'js';
  const projectDirPath = path.join(tempDirPath, 'project');
  fs.mkdirSync(path.join(projectDirPath, 'src'), { recursive: true });
  const files = {
    '.gitignore': 'node_modules\n',
    'package.json': '{ "type": "module" }',
    'tsconfig.json': '{ "compilerOptions": { "module": "NodeNext", "strict": true }, "include": ["src"] }',
    [`src/right.${extension}`]: 'export const used = 1;\n',
    [`src/wrong.${extension}`]: 'const unused = 1;\nexport const used = 1;\n',
    ...(peerDependencies?.['@next/eslint-plugin-next'] && {
      'src/wrongImage.jsx': 'export function Image() {\n  return <img alt="" src="/a.png" />;\n}\n',
    }),
  };
  for (const [file, content] of Object.entries(files)) fs.writeFileSync(path.join(projectDirPath, file), content);

  const eslintPath = path.join(dirPath, 'node_modules/eslint/bin/eslint.js');
  const configPath = path.join(packedDirPath, 'eslint.config.js');
  const { stderr, stdout } = await Bun.$`node ${eslintPath} --config ${configPath} --format json src`
    .cwd(projectDirPath)
    .nothrow()
    .quiet();
  expect(stdout.toString(), stderr.toString()).not.toBeEmpty();
  const results = eslintResultsSchema.parse(JSON.parse(stdout.toString()));
  const ruleIds = Object.fromEntries(
    results.map(({ filePath, messages }) => [path.parse(filePath).name, messages.map(({ ruleId }) => ruleId)])
  );
  expect(ruleIds).toEqual({
    right: [],
    wrong: ['unused-imports/no-unused-vars'],
    ...('src/wrongImage.jsx' in files && { wrongImage: ['@next/next/no-img-element'] }),
  });
}

function readManifest(dirPath: string): z.infer<typeof manifestSchema> {
  const content = fs.readFileSync(path.join(dirPath, 'package.json'), 'utf8');
  const manifest: unknown = JSON.parse(content);
  return manifestSchema.parse({ files: [], ...z.looseObject({}).parse(manifest) });
}

function listStrings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  return value && typeof value === 'object' ? Object.values(value).flatMap((child) => listStrings(child)) : [];
}
