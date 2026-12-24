import type {
  UnknownPlugin,
  UnknownProviderPlugin,
  UnknownSearchProviderPlugin,
} from '../../index.js'
import type {
  Body,
  CompanionFile,
  Meta,
  UppyFileNonGhost,
} from '../../utils/index.js'

import { getSafeFileId } from '../../utils/index.js'
import companionFileToUppyFile from './companionFileToUppyFile.js'

const addFiles = <M extends Meta, B extends Body>(
  companionFiles: CompanionFile[],
  plugin: UnknownPlugin<M, B>,
  provider:
    | UnknownProviderPlugin<M, B>['provider']
    | UnknownSearchProviderPlugin<M, B>['provider'],
): boolean => {
  const uppyFiles = companionFiles.map((f) =>
    companionFileToUppyFile<M, B>(f, plugin, provider),
  )

  const filesToAdd: UppyFileNonGhost<M, B>[] = []
  const filesAlreadyAdded: UppyFileNonGhost<M, B>[] = []
  const { whenFull } = plugin.uppy.opts.restrictions
  for (const file of uppyFiles) {
    const id = getSafeFileId(file, plugin.uppy.getID())
    // a file that failed to upload can be picked again to replace it
    const replacesFailedFile =
      whenFull === 'replace' && Boolean(plugin.uppy.getFile(id)?.error)
    if (plugin.uppy.checkIfFileAlreadyExists(id) && !replacesFailedFile) {
      filesAlreadyAdded.push(file)
    } else {
      filesToAdd.push(file)
    }
  }

  if (filesAlreadyAdded.length > 0) {
    plugin.uppy.info(
      plugin.uppy.i18n('filesAlreadyExist', {
        smart_count: filesAlreadyAdded.length,
      }),
    )
  }
  // `uppy.addFiles` reports files rejected by restrictions or
  // `onBeforeFileAdded` with `info` instead of throwing.
  let addedCount = 0
  const onFilesAdded = (added: unknown[]) => {
    addedCount = added.length
  }
  plugin.uppy.on('files-added', onFilesAdded)
  try {
    plugin.uppy.addFiles(filesToAdd)
  } finally {
    plugin.uppy.off('files-added', onFilesAdded)
  }
  if (addedCount > 0) {
    plugin.uppy.info(
      plugin.uppy.i18n('addedNumFiles', { numFiles: addedCount }),
    )
  }
  return filesToAdd.length === 0 || addedCount > 0
}

export default addFiles
