# babel-configs

A set of babel config files for my repositories.
Install `@willbooster/babel-configs` and the peer dependencies required by the config file you use.
The configs work only with Babel 7.

## `babel.config.cjs`

```sh
yarn add -D @willbooster/babel-configs \
    @babel/core@7 \
    @babel/plugin-proposal-class-properties@7 \
    @babel/plugin-proposal-numeric-separator@7 \
    @babel/preset-env@7 \
    @babel/preset-typescript@7 \
    babel-plugin-transform-remove-console
```

## `babel.corejs.config.cjs`

This config also requires the optional `core-js` peer dependency.

```sh
yarn add -D @willbooster/babel-configs \
    @babel/core@7 \
    @babel/plugin-proposal-class-properties@7 \
    @babel/plugin-proposal-numeric-separator@7 \
    @babel/preset-env@7 \
    @babel/preset-typescript@7 \
    babel-plugin-transform-remove-console \
    core-js
```

## `babel.react.config.cjs`

This config also requires the optional `@babel/preset-react` peer dependency.

```sh
yarn add -D @willbooster/babel-configs \
    @babel/core@7 \
    @babel/plugin-proposal-class-properties@7 \
    @babel/plugin-proposal-numeric-separator@7 \
    @babel/preset-env@7 \
    @babel/preset-react@7 \
    @babel/preset-typescript@7 \
    babel-plugin-transform-remove-console
```

## `babel.corejs.react.config.cjs`

This config also requires the optional `@babel/preset-react` and `core-js` peer dependencies.

```sh
yarn add -D @willbooster/babel-configs \
    @babel/core@7 \
    @babel/plugin-proposal-class-properties@7 \
    @babel/plugin-proposal-numeric-separator@7 \
    @babel/preset-env@7 \
    @babel/preset-react@7 \
    @babel/preset-typescript@7 \
    babel-plugin-transform-remove-console \
    core-js
```
