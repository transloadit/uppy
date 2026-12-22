import type { Locale } from '@uppy/core/utils'

const pt_BR: Locale<0 | 1> = {
  strings: {},
  pluralize(n) {
    if (n === 1) {
      return 0
    }
    return 1
  },
}

pt_BR.strings = {
  actionFailed: 'A ação falhou',
  addBulkFilesFailed: {
    '0': 'Falha ao adicionar %{smart_count} arquivo devido a um erro interno',
    '1': 'Falha ao adicionar %{smart_count} arquivos devido a erros internos',
  },
  addedNumFiles: '%{numFiles} arquivo(s) adicionado(s)',
  addingMoreFiles: 'Adicionando mais arquivos',
  additionalRestrictionsFailed:
    '%{count} restrições adicionais não foram cumpridas',
  addMore: 'Adicionar mais',
  addMoreFiles: 'Adicionar mais arquivos',
  aggregateExceedsSize:
    'Você selecionou %{size} de arquivos, mas o tamanho máximo permitido é %{sizeAllowed}',
  allFilesFromFolderNamed: 'Todos os arquivos da pasta %{name}',
  allowAccessDescription:
    'Para poder tirar fotos e gravar vídeos com sua câmera, por favor permita o acesso a câmera para esse site.',
  allowAccessTitle: 'Por favor, permita o acesso à sua câmera',
  allowAudioAccessDescription:
    'Para poder gravar áudio, por favor permita o acesso ao microfone para esse site.',
  allowAudioAccessTitle: 'Por favor, permita o acesso ao microfone',
  aspectRatioLandscape: 'Recortar paisagem (16:9)',
  aspectRatioPortrait: 'Recortar retrato (9:16)',
  aspectRatioSquare: 'Recortar quadrado',
  authAborted: 'Autenticação cancelada',
  authenticate: 'Conectar',
  authenticateWith: 'Conectar com %{pluginName}',
  authenticateWithTitle:
    'Por favor conecte com %{pluginName} para selecionar arquivos',
  back: 'Voltar',
  browse: 'navegar',
  browseFiles: 'selecionar arquivos',
  browseFolders: 'selecionar pastas',
  bucketChanged:
    'A sessão de armazenamento agora mostra outro bucket, então a pasta foi recarregada e a seleção foi limpa. Selecione os arquivos novamente.',
  cancel: 'Cancelar',
  cancelAllUploads: 'Cancelar todos os envios',
  cancelUpload: 'Cancelar envio',
  cancelUploadWithFilename: 'Cancelar envio de %{file}',
  closeModal: 'Fechar Janela',
  companionError: 'Conexão com serviço falhou',
  companionUnauthorizeHint:
    'Para desautorizar sua conta %{provider}, por favor vá para %{url}',
  complete: 'Concluir',
  compressedX: '%{size} salvos ao comprimir imagens',
  compressingImages: 'Comprimindo imagens...',
  connectedToInternet: 'Conectado à internet',
  copiedSmartCdnUrl: 'URL do Smart CDN copiada para a área de transferência',
  copyLink: 'Copiar link',
  copyLinkToClipboardFallback: 'Copiar URL abaixo',
  copyLinkToClipboardSuccess: 'Link copiado para a área de transferência',
  copySmartCdnUrl: 'Copiar URL do Smart CDN',
  create: 'Criar',
  creatingAssembly: 'Preparando envio de arquivos...',
  creatingAssemblyFailed: 'Transloadit: Não foi possível criar o Assembly',
  dashboardTitle: 'Painel de Envio',
  dashboardWindowTitle:
    'Painel de envio de arquivos (pressione Esc para fechar)',
  dataUploadedOfTotal: '%{complete} de %{total}',
  dataUploadedOfUnknown: '%{complete} de total desconhecido',
  deleteConfirm: 'Excluir "%{name}"?',
  deleteFolderHint: 'A pasta e tudo o que há nela serão excluídos.',
  deleteItem: 'Excluir',
  deleteSelectedConfirm: {
    '0': 'Excluir %{smart_count} item?',
    '1': 'Excluir %{smart_count} itens?',
  },
  deleteSelectedFolderHint: {
    '0': 'A pasta selecionada e tudo o que há nela serão excluídos.',
    '1': 'As pastas selecionadas e tudo o que há nelas serão excluídos.',
  },
  deletingFiles: 'Excluindo %{done} de %{total} arquivos…',
  deletingItemFiles:
    'Excluindo item %{item} de %{items}: %{done} de %{total} arquivos…',
  deletingItems: 'Excluindo %{done} de %{total} itens…',
  dialogConfirm: 'OK',
  discardMediaFile: 'Descartar mídia',
  discardRecordedFile: 'Descartar gravação',
  done: 'Concluído',
  download: 'Baixar',
  downloadFailed: 'Não foi possível baixar este arquivo',
  dropHereOr: 'Solte aqui ou %{browse}',
  dropHint: 'Solte ou cole seus arquivos aqui',
  dropPasteBoth:
    'Solte ou cole arquivos aqui, %{browseFiles} ou %{browseFolders}',
  dropPasteFiles: 'Solte ou cole arquivos aqui ou %{browseFiles}',
  dropPasteFolders: 'Solte ou cole arquivos aqui ou %{browseFolders}',
  dropPasteImportBoth:
    'Solte ou cole arquivos aqui, %{browseFiles}, %{browseFolders} ou importe de:',
  dropPasteImportFiles:
    'Solte ou cole arquivos aqui ou %{browseFiles} ou importe de:',
  dropPasteImportFolders:
    'Solte ou cole arquivos aqui ou %{browseFolders} ou importe de:',
  editFile: 'Editar arquivo',
  editFileWithFilename: 'Editar arquivo %{file}',
  editImage: 'Editar imagem',
  editing: 'Editando %{file}',
  emptyFolderAdded: 'Nenhum arquivo foi adicionado da pasta vazia',
  encoding: 'Codificando...',
  enterCorrectUrl:
    'URL incorreta: Por favor, certifique-se de que você inseriu um link direto para um arquivo',
  enterTextToSearch: 'Digite texto para buscar imagens',
  enterUrlToImport: 'Insira a URL para importar um arquivo',
  error: 'Erro',
  exceedsSize: '%{file} excede o tamanho máximo permitido de %{size}',
  failedToAddFiles: 'Falha ao adicionar arquivos',
  failedToFetch: 'Falha ao buscar esta URL. Verifique se ela está correta.',
  failedToUpload: 'Falha ao enviar %{file}',
  filesAlreadyExist: {
    '0': '%{smart_count} arquivo não foi adicionado porque já existe',
    '1': '%{smart_count} arquivos não foram adicionados porque já existem',
  },
  filesUploadedOfTotal: {
    '0': '%{complete} de %{smart_count} arquivo enviado',
    '1': '%{complete} de %{smart_count} arquivos enviados',
  },
  filter: 'Filtrar',
  finishEditingFile: 'Finalizar edição de arquivo',
  flipHorizontal: 'Inverter',
  folderAdded: {
    '0': 'Adicionado %{smart_count} arquivo de %{folder}',
    '1': 'Adicionado %{smart_count} arquivos de %{folder}',
  },
  folderAlreadyAdded: 'A pasta "%{folder}" já foi adicionada',
  folderCreated: 'Pasta "%{name}" criada',
  generateImage: 'Gerar imagem',
  generateImagePlaceholder:
    'Um pôr do sol sereno sobre um lago na montanha, com pinheiros refletidos na água',
  generating1: 'A IA está pensando...',
  generating2: 'Processando pixels...',
  generating3: 'Invocando imagens...',
  generating4: 'A IA está trabalhando...',
  generating5: 'Fazendo mágica...',
  generatingThumbnails: 'Gerando thumbnails...',
  googleDrivePickerFailed:
    'Não foi possível carregar o Google Drive. Se isso continuar acontecendo, tente permitir cookies de terceiros para este site.',
  import: 'Importar',
  importFiles: 'Importar arquivos de:',
  importFrom: 'Importar de %{name}',
  inferiorSize:
    'Este arquivo é menor que o tamanho mínimo permitido de %{size}',
  itemActionsNamed: 'Ações para %{name}',
  itemDeleted: 'Excluído: "%{name}"',
  itemMoved: 'Movido para "%{path}"',
  itemRenamed: 'Renomeado para "%{name}"',
  itemsDeleted: {
    '0': '%{smart_count} item excluído',
    '1': '%{smart_count} itens excluídos',
  },
  itemsMoved: {
    '0': '%{smart_count} item movido',
    '1': '%{smart_count} itens movidos',
  },
  loadedXFiles: '%{numFiles} arquivo(s) carregado(s)',
  loading: 'Carregando...',
  logIn: 'Entrar',
  logOut: 'Sair',
  micDisabled: 'Acesso ao microfone negado pelo usuário',
  missingRequiredMetaField: 'Campos meta obrigatórios faltando',
  missingRequiredMetaFieldOnFile:
    'Campos meta obrigatórios faltando em %{fileName}',
  missingRequiredMetaFields: {
    '0': 'Campo meta obrigatório faltando: %{fields}.',
    '1': 'Campos meta obrigatórios faltando: %{fields}.',
  },
  move: 'Mover',
  moveSelected: 'Mover…',
  moveSelectedPrompt:
    'Pasta de destino, relativa à pasta raiz (deixe vazio para a pasta raiz):',
  moveSelectedTitle: {
    '0': 'Mover %{smart_count} item',
    '1': 'Mover %{smart_count} itens',
  },
  movingFiles: 'Movendo %{done} de %{total} arquivos…',
  movingItemFiles:
    'Movendo item %{item} de %{items}: %{done} de %{total} arquivos…',
  movingItems: 'Movendo %{done} de %{total} itens…',
  myDevice: 'Meu dispositivo',
  networkError:
    'Parece ser um erro de rede: o endpoint pode estar bloqueado por um provedor de internet ou por um firewall.',
  newFolder: 'Nova pasta…',
  newFolderPrompt: 'Nome da nova pasta:',
  newFolderTitle: 'Nova pasta',
  noAudioDescription:
    'Para gravar áudio, por favor conecte um microfone ou outro dispositivo de entrada de áudio',
  noAudioTitle: 'Nenhum microfone disponível',
  noCameraDescription:
    'Para tirar fotos ou gravar vídeos, por favor conecte uma câmera',
  noCameraTitle: 'Nenhuma câmera disponível',
  noDuplicates:
    "Não é possível adicionar o arquivo '%{fileName}', ele já foi adicionado",
  noFilesFound: 'Você não possui arquivos ou pastas aqui',
  noInternetConnection: 'Sem conexão com a internet',
  noMoreFilesAllowed: 'Não é possível adicionar mais arquivos',
  noSearchResults: 'Infelizmente, não há resultados para esta busca',
  openFolderNamed: 'Abrir pasta %{name}',
  pause: 'Pausar',
  pauseAllUploads: 'Pausar todos os envios',
  paused: 'Pausado',
  pauseUpload: 'Pausar envio de arquivos',
  pauseUploadWithFilename: 'Pausar envio de %{file}',
  pickFiles: 'Selecionar arquivos',
  pickPhotos: 'Selecionar fotos',
  pleaseWait: 'Por favor aguarde',
  pluginNameAudio: 'Áudio',
  pluginNameBox: 'Box',
  pluginNameCamera: 'Câmera',
  pluginNameDropbox: 'Dropbox',
  pluginNameFacebook: 'Facebook',
  pluginNameGoogleDrive: 'Google Drive',
  pluginNameGoogleDrivePicker: 'Google Drive',
  pluginNameGooglePhotosPicker: 'Google Photos',
  pluginNameOneDrive: 'OneDrive',
  pluginNameS3: 'S3',
  pluginNameScreenCapture: 'Screencast',
  pluginNameTransloaditStorage: 'Transloadit Storage',
  pluginNameUnsplash: 'Unsplash',
  pluginNameUrl: 'Link',
  pluginNameWebdav: 'WebDAV',
  pluginNameZoom: 'Zoom',
  pluginWebdavInputLabel:
    'URL WebDAV para um arquivo (exemplo: ownCloud ou Nextcloud)',
  poweredBy: 'Desenvolvido por %{uppy}',
  processingXFiles: {
    '0': 'Processando %{smart_count} arquivo',
    '1': 'Processando %{smart_count} arquivos',
  },
  recording: 'Gravando',
  recordingLength: 'Duração da gravação %{recording_length}',
  recordingStoppedMaxSize:
    'Gravação parada porque o tamanho do arquivo está prestes a exceder o limite',
  recordVideoBtn: 'Gravar vídeo',
  recoveredAllFiles:
    'Todos os arquivos foram restaurados. Você pode retomar o envio.',
  recoveredXFiles: {
    '0': 'Não foi possível restaurar 1 arquivo. Por favor, selecione-o novamente e retome o envio.',
    '1': 'Não foi possível restaurar %{smart_count} arquivos. Por favor, selecione-os novamente e retome o envio.',
  },
  removeFile: 'Remover arquivo',
  removeFileWithFilename: 'Remover arquivo %{file}',
  renameOrMove: 'Renomear ou mover…',
  renameOrMovePrompt: 'Novo nome, ou um caminho relativo à pasta raiz:',
  renameOrMoveTitle: 'Renomear ou mover "%{name}"',
  reSelect: 'Re-selecionar',
  resetFilter: 'Restaurar filtro',
  resetSearch: 'Restaurar busca',
  resume: 'Retomar',
  resumeAllUploads: 'Retomar todos os envios',
  resumeUpload: 'Retomar envio de arquivos',
  resumeUploadWithFilename: 'Retomar envio de %{file}',
  retry: 'Tentar novamente',
  retryUpload: 'Tentar enviar novamente',
  revert: 'Reverter',
  rotate: 'Girar',
  s3AlreadyExists: 'Já existe um arquivo ou pasta com esse nome',
  s3Conflict:
    'O arquivo mudou enquanto era movido. Atualize a pasta e tente novamente',
  s3DestinationMustBeFile:
    'O destino de um arquivo precisa ser um caminho de arquivo',
  s3FileTooLargeToMove:
    'Arquivos maiores que 5 GB não podem ser movidos ou renomeados aqui',
  s3FolderIntoItself: 'Uma pasta não pode ser movida para dentro dela mesma',
  s3FolderMoveNotSupported: 'Pastas precisam ser movidas item por item',
  s3FolderNotEmpty: 'A pasta não está vazia',
  s3InvalidGrant: 'Não foi possível verificar seu acesso a este armazenamento',
  s3InvalidName: 'Esse nome não é permitido',
  s3NotConfigured: 'Este armazenamento não está disponível',
  s3NotFound: 'O arquivo ou pasta não existe mais',
  s3OutsideAllowedFolder:
    'Esse caminho está fora da pasta à qual você tem acesso',
  s3ReadOnlySession: 'Sua sessão é somente leitura',
  s3RequestFailed: 'A solicitação ao armazenamento falhou',
  s3SelectedInOtherSession:
    'Este arquivo foi selecionado em outra sessão de armazenamento. Reconecte e selecione-o novamente',
  save: 'Salvar',
  saveChanges: 'Salvar alterações',
  search: 'Buscar',
  searchImages: 'Buscar por imagens',
  selectX: {
    '0': 'Selecionar %{smart_count}',
    '1': 'Selecionar %{smart_count}',
  },
  sessionRestored: 'Sessão restaurada',
  sharedWithMe: 'Compartilhados comigo',
  showErrorDetails: 'Mostrar detalhes do erro',
  signInWithGoogle: 'Entrar com Google',
  smartCdnUrlPrompt: 'URL do Smart CDN:',
  smile: 'Sorria!',
  startAudioRecording: 'Iniciar gravação de áudio',
  startCapturing: 'Iniciar captura de tela',
  startRecording: 'Começar gravação de vídeo',
  stopAudioRecording: 'Parar gravação de áudio',
  stopCapturing: 'Parar captura de tela',
  stopRecording: 'Parar gravação de vídeo',
  storageNotConnected: 'Conecte-se ao Transloadit Storage antes de enviar',
  storing: 'Armazenando…',
  streamActive: 'Stream ativo',
  streamPassive: 'Stream inativo',
  submitRecordedFile: 'Enviar arquivo gravado',
  takePicture: 'Tirar uma foto',
  takePictureBtn: 'Tirar foto',
  takeScreenshot: 'Tirar screenshot',
  unnamed: 'Sem nome',
  upload: 'Enviar arquivos',
  uploadComplete: 'Envio de arquivos finalizado',
  uploadFailed: 'Envio de arquivos falhou',
  uploadFiles: 'Enviar arquivos',
  uploadFolderLoading:
    'Aguarde a pasta terminar de carregar e tente enviar novamente',
  uploading: 'Enviando',
  uploadingXFiles: {
    '0': 'Enviando %{smart_count} arquivo',
    '1': 'Enviando %{smart_count} arquivos',
  },
  uploadPaused: 'Envio de arquivos pausado',
  uploadQueuedElsewhere:
    'Envie ou remova primeiro os arquivos na fila: eles vão para outra pasta',
  uploadStalled:
    'Envio não fez nenhum progresso por %{seconds} segundos. Você pode tentar novamente.',
  uploadXFiles: {
    '0': 'Enviar %{smart_count} arquivo',
    '1': 'Enviar %{smart_count} arquivos',
  },
  uploadXNewFiles: {
    '0': 'Enviar +%{smart_count} arquivo',
    '1': 'Enviar +%{smart_count} arquivos',
  },
  webdavCannotConnect: 'Não foi possível conectar ao servidor',
  webdavInvalidUrl: 'Digite uma URL WebDAV válida',
  webdavLoginFailed:
    'O servidor WebDAV recusou o login. Verifique a URL e a senha',
  xFilesSelected: {
    '0': '%{smart_count} arquivo selecionado',
    '1': '%{smart_count} arquivos selecionados',
  },
  xMoreFilesAdded: {
    '0': '%{smart_count} arquivo adicionado',
    '1': '%{smart_count} arquivos adicionados',
  },
  xTimeLeft: '%{time} restantes',
  youCanOnlyUploadFileTypes: 'Você pode enviar apenas arquivos: %{types}',
  youCanOnlyUploadX: {
    '0': 'Você pode enviar apenas %{smart_count} arquivo',
    '1': 'Você pode enviar apenas %{smart_count} arquivos',
  },
  youHaveToAtLeastSelectX: {
    '0': 'Você precisa selecionar pelo menos %{smart_count} arquivo',
    '1': 'Você precisa selecionar pelo menos %{smart_count} arquivos',
  },
  zoomIn: 'Aumentar o zoom',
  zoomOut: 'Diminuir o zoom',
}

// @ts-expect-error untyped
if (typeof Uppy !== 'undefined') {
  // @ts-expect-error untyped
  globalThis.Uppy.locales.pt_BR = pt_BR
}

export default pt_BR
