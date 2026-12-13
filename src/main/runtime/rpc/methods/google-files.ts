// google.drive.*, google.docs.*, google.sheets.*: files as a Google account signed in on this host,
// for its owner or a bot whose Google is on. Tokens never leave the host.
import {
  makeFolder,
  moveDrive,
  searchDrive,
  shareDrive,
  uploadDrive
} from '../../../google/google-drive'
import { downloadDrive, readDrive } from '../../../google/google-drive-read'
import {
  appendDoc,
  commentOnDoc,
  createDoc,
  readDoc,
  replaceInDoc
} from '../../../google/google-docs'
import {
  appendSheet,
  createSheet,
  readSheet,
  upsertSheet,
  writeSheet
} from '../../../google/google-sheets'
import {
  DocsAppendParams,
  DocsCommentParams,
  DocsCreateParams,
  DocsReadParams,
  DocsReplaceParams,
  DriveDownloadParams,
  DriveListParams,
  DriveMkdirParams,
  DriveMoveParams,
  DriveReadParams,
  DriveSearchParams,
  DriveShareParams,
  DriveUploadParams,
  SheetsAppendParams,
  SheetsCreateParams,
  SheetsReadParams,
  SheetsUpsertParams,
  SheetsWriteParams
} from '../../../../shared/rpc-contract/google-files-params'
import { defineMethod, type RpcContext } from '../core'
import { attributedGoogleText, googleApiForCaller, googleWriteAskedBy } from '../google-caller-api'

const driveApi = (
  params: Parameters<typeof googleApiForCaller>[0],
  context: RpcContext,
  operation: 'read' | 'write',
  actionKind: string
) => googleApiForCaller(params, context, [], { connector: 'google_drive', operation, actionKind })

export const GOOGLE_FILES_METHODS = [
  defineMethod({
    name: 'google.drive.search',
    permission: 'workspace',
    share: 'not-shared',
    params: DriveSearchParams,
    handler: async (params, context) =>
      searchDrive(await driveApi(params, context, 'read', 'google.drive.search'), params)
  }),
  defineMethod({
    name: 'google.drive.list',
    permission: 'workspace',
    share: 'not-shared',
    params: DriveListParams,
    handler: async (params, context) =>
      searchDrive(await driveApi(params, context, 'read', 'google.drive.list'), {
        ...params,
        in: params.folder
      })
  }),
  defineMethod({
    name: 'google.drive.read',
    permission: 'workspace',
    share: 'not-shared',
    params: DriveReadParams,
    handler: async (params, context) =>
      readDrive(await driveApi(params, context, 'read', 'google.drive.read'), params)
  }),
  defineMethod({
    name: 'google.drive.download',
    permission: 'workspace',
    share: 'not-shared',
    params: DriveDownloadParams,
    handler: async (params, context) =>
      downloadDrive(await driveApi(params, context, 'read', 'google.drive.download'), params.ref)
  }),
  defineMethod({
    name: 'google.drive.upload',
    permission: 'workspace',
    share: 'not-shared',
    params: DriveUploadParams,
    handler: async (params, context) =>
      uploadDrive(await driveApi(params, context, 'write', 'google.drive.upload'), {
        ...params,
        askedBy: await googleWriteAskedBy(params, context)
      })
  }),
  defineMethod({
    name: 'google.drive.mkdir',
    permission: 'workspace',
    share: 'not-shared',
    params: DriveMkdirParams,
    handler: async (params, context) =>
      makeFolder(await driveApi(params, context, 'write', 'google.drive.mkdir'), {
        ...params,
        askedBy: await googleWriteAskedBy(params, context)
      })
  }),
  defineMethod({
    name: 'google.drive.move',
    permission: 'workspace',
    share: 'not-shared',
    params: DriveMoveParams,
    handler: async (params, context) =>
      moveDrive(await driveApi(params, context, 'write', 'google.drive.move'), params)
  }),
  defineMethod({
    name: 'google.drive.share',
    permission: 'workspace',
    share: 'not-shared',
    params: DriveShareParams,
    handler: async (params, context) =>
      shareDrive(await driveApi(params, context, 'write', 'google.drive.share'), {
        ...params,
        askedBy: await googleWriteAskedBy(params, context)
      })
  }),
  defineMethod({
    name: 'google.docs.read',
    permission: 'workspace',
    share: 'not-shared',
    params: DocsReadParams,
    handler: async (params, context) =>
      readDoc(await driveApi(params, context, 'read', 'google.docs.read'), params)
  }),
  defineMethod({
    name: 'google.docs.create',
    permission: 'workspace',
    share: 'not-shared',
    params: DocsCreateParams,
    handler: async (params, context) =>
      createDoc(await driveApi(params, context, 'write', 'google.docs.create'), {
        ...params,
        askedBy: await googleWriteAskedBy(params, context)
      })
  }),
  defineMethod({
    name: 'google.docs.append',
    permission: 'workspace',
    share: 'not-shared',
    params: DocsAppendParams,
    handler: async (params, context) =>
      appendDoc(await driveApi(params, context, 'write', 'google.docs.append'), params)
  }),
  defineMethod({
    name: 'google.docs.replace',
    permission: 'workspace',
    share: 'not-shared',
    params: DocsReplaceParams,
    handler: async (params, context) =>
      replaceInDoc(await driveApi(params, context, 'write', 'google.docs.replace'), params)
  }),
  defineMethod({
    name: 'google.docs.comment',
    permission: 'workspace',
    share: 'not-shared',
    params: DocsCommentParams,
    handler: async (params, context) =>
      commentOnDoc(await driveApi(params, context, 'write', 'google.docs.comment'), {
        ...params,
        text: (await attributedGoogleText(params.text, params, context)) ?? params.text
      })
  }),
  defineMethod({
    name: 'google.sheets.create',
    permission: 'workspace',
    share: 'not-shared',
    params: SheetsCreateParams,
    handler: async (params, context) =>
      createSheet(await driveApi(params, context, 'write', 'google.sheets.create'), params.title)
  }),
  defineMethod({
    name: 'google.sheets.read',
    permission: 'workspace',
    share: 'not-shared',
    params: SheetsReadParams,
    handler: async (params, context) =>
      readSheet(await driveApi(params, context, 'read', 'google.sheets.read'), params)
  }),
  defineMethod({
    name: 'google.sheets.write',
    permission: 'workspace',
    share: 'not-shared',
    params: SheetsWriteParams,
    handler: async (params, context) =>
      writeSheet(await driveApi(params, context, 'write', 'google.sheets.write'), params)
  }),
  defineMethod({
    name: 'google.sheets.append',
    permission: 'workspace',
    share: 'not-shared',
    params: SheetsAppendParams,
    handler: async (params, context) =>
      appendSheet(await driveApi(params, context, 'write', 'google.sheets.append'), params)
  }),
  defineMethod({
    name: 'google.sheets.upsert',
    permission: 'workspace',
    share: 'not-shared',
    params: SheetsUpsertParams,
    handler: async (params, context) =>
      upsertSheet(await driveApi(params, context, 'write', 'google.sheets.upsert'), params)
  })
] as const
