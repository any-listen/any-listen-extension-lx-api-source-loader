import type { ExtensionConfig } from '@any-listen/extension-kit/config'

import pkg from './package.json' with { type: 'json' }

const config: ExtensionConfig = {
  id: 'lx-api-source-loader',
  name: 'LX Music API Source Loader',
  description: '{description}',
  version: pkg.version,
  homepage: pkg.homepage,
  license: pkg.license,
  author: pkg.author,
  target_engine: '1.3.1',
  categories: [],
  tags: [],
  download_url_template: 'https://github.com/any-listen/any-listen-extension-lx-api-source-loader/releases/download/v{version}',
  icon: './resources/icon.png',
  grant: ['internet', 'isolate_context'],
  contributes: {
    settings: [
      {
        field: 'enabledCache',
        name: '{settings.enabledCache}',
        description: '{settings.enabledCacheDescription}',
        type: 'boolean',
        default: false,
      },
      {
        field: 'enabledSourceLogout',
        name: '{settings.enabledSourceLogout}',
        description: '{settings.enabledSourceLogoutDescription}',
        type: 'boolean',
        default: false,
      },
      {
        field: 'enabledScripts',
        name: '{settings.scriptSources}',
        description: '{settings.scriptSourcesDescription}',
        type: 'configCheckboxMultiple',
        enumConfigFiled: 'importedScriptSources',
        enumFiled: 'id',
        enumNameFiled: 'name',
        enumDescriptionFiled: 'fileDesc',
        removeable: true,
        actionCommands: ['addLocalSource', 'addRemoteSource', 'updateSources', 'checkSources', 'exportSources'],
        actionCommandNames: [
          '{settings.addLocalSource}',
          '{settings.addRemoteSource}',
          '{command.updateSourcesName}',
          '{command.checkSourcesName}',
          '{command.exportSourcesName}',
        ],
      },
      {
        field: 'rotationEnabled',
        name: '{settings.rotation}',
        description: '{settings.rotationDescription}',
        type: 'boolean',
        default: false,
      },
      {
        field: 'methodTimeout',
        name: '{settings.methodTimeout}',
        description: '{settings.methodTimeoutDescription}',
        type: 'input',
        default: '10000',
      },
      {
        field: 'probeQuery',
        name: '{settings.probeQuery}',
        description: '{settings.probeQueryDescription}',
        type: 'input',
        default: '周杰伦',
      },
      {
        field: 'probeIdKw',
        name: '{settings.probeIdKw}',
        description: '{settings.probeIdDescription}',
        type: 'input',
        default: '382425',
      },
      {
        field: 'probeIdKg',
        name: '{settings.probeIdKg}',
        description: '{settings.probeIdDescription}',
        type: 'input',
        default: '08228af3cb404e8a4e7e9871bf543ff6',
      },
      {
        field: 'probeIdTx',
        name: '{settings.probeIdTx}',
        description: '{settings.probeIdDescription}',
        type: 'input',
        default: '0039MnYb0qxYhV',
      },
      {
        field: 'probeIdWy',
        name: '{settings.probeIdWy}',
        description: '{settings.probeIdDescription}',
        type: 'input',
        default: '186016',
      },
      {
        field: 'probeIdMg',
        name: '{settings.probeIdMg}',
        description: '{settings.probeIdDescription}',
        type: 'input',
        default: '1002531572',
      },
      {
        field: 'updateIntervalHours',
        name: '{settings.updateInterval}',
        description: '{settings.updateIntervalDescription}',
        type: 'selection',
        default: '0',
        enum: ['0', '6', '12', '24', '168'],
        enumName: [
          '{settings.updateIntervalOff}',
          '{settings.updateInterval6h}',
          '{settings.updateInterval12h}',
          '{settings.updateInterval24h}',
          '{settings.updateInterval7d}',
        ],
      },
    ],
    resource: [
      {
        id: 'kw',
        name: '{kwName}',
        resource: ['musicUrl'],
      },
      {
        id: 'tx',
        name: '{txName}',
        resource: ['musicUrl'],
      },
      {
        id: 'wy',
        name: '{wyName}',
        resource: ['musicUrl'],
      },
      {
        id: 'kg',
        name: '{kgName}',
        resource: ['musicUrl'],
      },
      {
        id: 'mg',
        name: '{mgName}',
        resource: ['musicUrl'],
      },
    ],
    commands: [
      {
        command: 'addLocalSource',
        name: '{command.addLocalSourceName}',
        description: '{command.addLocalSourceDescription}',
      },
      {
        command: 'addRemoteSource',
        name: '{command.addRemoteSourceName}',
        description: '{command.addRemoteSourceDescription}',
      },
      {
        command: 'updateSources',
        name: '{command.updateSourcesName}',
        description: '{command.updateSourcesDescription}',
      },
      {
        command: 'checkSources',
        name: '{command.checkSourcesName}',
        description: '{command.checkSourcesDescription}',
      },
      {
        command: 'exportSources',
        name: '{command.exportSourcesName}',
        description: '{command.exportSourcesDescription}',
      },
    ],
  },
  buildConfig: {
    isIsolateMode: true,
  },
}

export default config
