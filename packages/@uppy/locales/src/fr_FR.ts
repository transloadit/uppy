import type { Locale } from '@uppy/core/utils'

const fr_FR: Locale<0 | 1> = {
  strings: {},
  pluralize(n) {
    if (n <= 1) {
      return 0
    }
    return 1
  },
}

fr_FR.strings = {
  actionFailed: 'L’action a échoué',
  addBulkFilesFailed: {
    '0': 'L’ajout de %{smart_count} fichier a échoué en raison d’une erreur interne',
    '1': 'L’ajout de %{smart_count} fichiers a échoué en raison d’erreurs internes',
  },
  addedNumFiles: '%{numFiles} fichier(s) ajouté(s)',
  addingMoreFiles: 'Ajout de fichiers',
  additionalRestrictionsFailed:
    '%{count} restrictions supplémentaires n’ont pas été respectées',
  addMore: 'Ajouter d’autres',
  addMoreFiles: 'Ajouter d’autres fichiers',
  aggregateExceedsSize:
    'Vous avez sélectionné %{size} de fichiers, mais la taille maximale autorisée est %{sizeAllowed}',
  allFilesFromFolderNamed: 'Tous les fichiers du dossier %{name}',
  allowAccessDescription:
    'Pour prendre des photos ou enregistrer une vidéo, veuillez autoriser l’accès à votre caméra pour ce site.',
  allowAccessTitle: 'Veuillez autoriser l’accès à votre caméra',
  allowAudioAccessDescription:
    'Pour enregistrer de l’audio, veuillez autoriser l’accès au microphone pour ce site.',
  allowAudioAccessTitle: 'Veuillez autoriser l’accès au microphone',
  aspectRatioLandscape: 'Recadrer en paysage (16:9)',
  aspectRatioPortrait: 'Recadrer en portrait (9:16)',
  aspectRatioSquare: 'Recadrer pour obtenir une photo carrée',
  authAborted: 'Authentification interrompue',
  authenticate: 'Se connecter',
  authenticateWith: 'Se connecter à %{pluginName}',
  authenticateWithTitle:
    'Veuillez vous authentifier avec %{pluginName} pour sélectionner les fichiers',
  back: 'Retour',
  browse: 'naviguer',
  browseFiles: 'naviguer dans les fichiers',
  browseFolders: 'naviguer dans les dossiers',
  bucketChanged:
    'La session de stockage affiche désormais un autre bucket : le dossier a donc été rechargé et la sélection effacée. Sélectionnez à nouveau les fichiers.',
  cancel: 'Annuler',
  cancelAllUploads: 'Annuler tous les téléversements',
  cancelUpload: 'Annuler le téléversement',
  cancelUploadWithFilename: 'Annuler le téléversement de %{file}',
  closeModal: 'Fermer la fenêtre',
  companionError: 'Connexion à Companion a échoué',
  companionUnauthorizeHint:
    'Pour vous déconnecter de votre compte %{provider}, veuillez aller à %{url}',
  complete: 'Terminé',
  compressedX: '%{size} économisé(s) par la compression',
  compressingImages: 'Compression des images…',
  connectedToInternet: 'Connecté à Internet',
  copiedSmartCdnUrl: 'URL Smart CDN copiée dans le presse-papiers',
  copyLink: 'Copier le lien',
  copyLinkToClipboardFallback: 'Copier le lien ci-dessous',
  copyLinkToClipboardSuccess: 'Lien copié',
  copySmartCdnUrl: 'Copier l’URL Smart CDN',
  create: 'Créer',
  creatingAssembly: 'Préparation du téléversement…',
  creatingAssemblyFailed: 'Transloadit: Impossible de créer Assembly',
  dashboardTitle: 'Téléverseur de fichiers',
  dashboardWindowTitle:
    'Fenêtre de téléversement de fichiers (Appuyez sur Échap pour fermer)',
  dataUploadedOfTotal: '%{complete} sur %{total}',
  dataUploadedOfUnknown: '%{complete} sur un total inconnu',
  deleteConfirm: 'Supprimer "%{name}" ?',
  deleteFolderHint: 'Le dossier et tout son contenu seront supprimés.',
  deleteItem: 'Supprimer',
  deleteSelectedConfirm: {
    '0': 'Supprimer %{smart_count} élément ?',
    '1': 'Supprimer %{smart_count} éléments ?',
  },
  deleteSelectedFolderHint: {
    '0': 'Le dossier sélectionné et tout son contenu seront supprimés.',
    '1': 'Les dossiers sélectionnés et tout leur contenu seront supprimés.',
  },
  deletingFiles: 'Suppression des fichiers : %{done} sur %{total}…',
  deletingItemFiles:
    'Suppression de l’élément %{item} sur %{items} : fichiers %{done} sur %{total}…',
  deletingItems: 'Suppression des éléments : %{done} sur %{total}…',
  dialogConfirm: 'OK',
  discardMediaFile: 'Supprimer le média',
  discardRecordedFile: 'Supprimer le fichier enregistré',
  done: 'Terminé',
  download: 'Télécharger',
  downloadFailed: 'Impossible de télécharger ce fichier',
  dropHereOr: 'Déposer ici ou %{browse}',
  dropHint: 'Déposez vos fichiers ici',
  dropPasteBoth: 'Déposer les fichiers ici, %{browseFiles} ou %{browseFolders}',
  dropPasteFiles: 'Déposer les fichiers ici ou %{browseFiles}',
  dropPasteFolders: 'Déposer les fichiers ici ou %{browseFolders}',
  dropPasteImportBoth:
    'Déposer les fichiers ici, %{browseFiles}, %{browseFolders} ou importer depuis :',
  dropPasteImportFiles:
    'Déposer les fichiers ici, %{browseFiles} ou importer depuis :',
  dropPasteImportFolders:
    'Déposer les fichiers ici, %{browseFolders} ou importer depuis :',
  editFile: 'Modifier le fichier',
  editImage: 'Modifier l’image',
  editFileWithFilename: 'Modifier le fichier %{file}',
  editing: 'Modification en cours de %{file}',
  emptyFolderAdded: 'Aucun fichier n’a été ajouté depuis un dossier vide',
  encoding: 'Traitement…',
  enterCorrectUrl:
    'Lien incorrect : assurez-vous que vous entrez un lien direct vers le fichier',
  enterTextToSearch: 'Entrez un texte pour rechercher des images',
  enterUrlToImport: 'Entrez le lien pour importer un fichier',
  error: 'Erreur',
  exceedsSize:
    'Le fichier %{file} dépasse la taille maximale autorisée de %{size}',
  failedToAddFiles: 'L’ajout des fichiers a échoué',
  failedToFetch:
    'Companion a échoué à récupérer ce lien, assurez-vous qu’il est correct',
  failedToUpload: 'Le téléversement de %{file} a échoué',
  filesAlreadyExist: {
    '0': '%{smart_count} fichier n’a pas été ajouté car il existe déjà',
    '1': '%{smart_count} fichiers n’ont pas été ajoutés car ils existent déjà',
  },
  filesUploadedOfTotal: {
    '0': '%{complete} sur %{smart_count} fichier téléversé',
    '1': '%{complete} sur %{smart_count} fichiers téléversés',
  },
  filter: 'Filtrer',
  finishEditingFile: 'Terminer l’édition du fichier',
  flipHorizontal: 'Retourner horizontalement',
  folderAdded: {
    '0': '%{smart_count} fichier ajouté de %{folder}',
    '1': '%{smart_count} fichiers ajoutés de %{folder}',
  },
  folderAlreadyAdded: 'Le dossier "%{folder}" a déjà été ajouté',
  folderCreated: 'Dossier "%{name}" créé',
  generateImage: 'Générer une image',
  generateImagePlaceholder:
    'Un coucher de soleil paisible sur un lac de montagne, avec des pins qui se reflètent dans l’eau',
  generating1: 'L’IA réfléchit…',
  generating2: 'Traitement des pixels…',
  generating3: 'Les images arrivent…',
  generating4: 'L’IA travaille…',
  generating5: 'La magie opère…',
  generatingThumbnails: 'Génération des vignettes…',
  googleDrivePickerFailed:
    'Impossible de charger Google Drive. Si le problème persiste, essayez d’autoriser les cookies tiers pour ce site.',
  import: 'Importer',
  importFiles: 'Importer des fichiers depuis :',
  importFrom: 'Importer de %{name}',
  inferiorSize: 'Ce fichier est plus petit que la taille autorisée de %{size}',
  itemActionsNamed: 'Actions pour %{name}',
  itemDeleted: '"%{name}" supprimé',
  itemMoved: 'Déplacé vers "%{path}"',
  itemRenamed: 'Renommé en "%{name}"',
  itemsDeleted: {
    '0': '%{smart_count} élément supprimé',
    '1': '%{smart_count} éléments supprimés',
  },
  itemsMoved: {
    '0': '%{smart_count} élément déplacé',
    '1': '%{smart_count} éléments déplacés',
  },
  loadedXFiles: 'Chargé %{numFiles} fichiers',
  loading: 'Chargement…',
  logIn: 'Se connecter',
  logOut: 'Déconnexion',
  micDisabled: 'Accès au micro refusé par l’utilisateur',
  missingRequiredMetaField: 'Champ méta requis manquant',
  missingRequiredMetaFieldOnFile:
    'Champs méta requis manquants dans %{fileName}',
  missingRequiredMetaFields: {
    '0': 'Champ méta requis manquant : %{fields}.',
    '1': 'Champs méta requis manquants : %{fields}.',
  },
  move: 'Déplacer',
  moveSelected: 'Déplacer…',
  moveSelectedPrompt:
    'Dossier de destination, relatif au dossier racine (laissez vide pour le dossier racine) :',
  moveSelectedTitle: {
    '0': 'Déplacer %{smart_count} élément',
    '1': 'Déplacer %{smart_count} éléments',
  },
  movingFiles: 'Déplacement des fichiers : %{done} sur %{total}…',
  movingItemFiles:
    'Déplacement de l’élément %{item} sur %{items} : fichiers %{done} sur %{total}…',
  movingItems: 'Déplacement des éléments : %{done} sur %{total}…',
  myDevice: 'Mon Appareil',
  networkError:
    'Il semble s’agir d’une erreur réseau : le point d’accès est peut-être bloqué par un fournisseur d’accès à Internet ou par un pare-feu.',
  newFolder: 'Nouveau dossier…',
  newFolderPrompt: 'Nom du nouveau dossier :',
  newFolderTitle: 'Nouveau dossier',
  noAudioDescription:
    'Pour enregistrer de l’audio, veuillez connecter un microphone ou un autre appareil d’entrée audio',
  noAudioTitle: 'Microphone non disponible',
  noCameraDescription:
    'Pour prendre des photos ou enregistrer une vidéo, veuillez connecter une caméra',
  noCameraTitle: 'Caméra non disponible',
  noDuplicates: 'Impossible d’ajouter le fichier "%{fileName}", il existe déjà',
  noFilesFound: 'Vous n’avez aucun fichier ou dossier ici',
  noInternetConnection: 'Pas de connexion à Internet',
  noMoreFilesAllowed:
    'Impossible d’ajouter de nouveaux fichiers: en cours de chargement ',
  noSearchResults:
    'Malheureusement, il n’y a aucun résultat pour cette recherche',
  openFolderNamed: 'Ouvrir %{name}',
  pause: 'Pause',
  pauseAllUploads: 'Mettre en pause tous les téléversements',
  pauseUpload: 'Mettre en pause le téléversement',
  pauseUploadWithFilename: 'Mettre en pause le téléversement de %{file}',
  paused: 'En pause',
  pickFiles: 'Choisir des fichiers',
  pickPhotos: 'Choisir des photos',
  pleaseWait: 'Veuillez patienter',
  pluginNameAudio: 'Audio',
  pluginNameBox: 'Box',
  pluginNameCamera: 'Caméra',
  pluginNameDropbox: 'Dropbox',
  pluginNameFacebook: 'Facebook',
  pluginNameGoogleDrive: 'Google Drive',
  pluginNameGoogleDrivePicker: 'Google Drive',
  pluginNameGooglePhotosPicker: 'Google Photos',
  pluginNameOneDrive: 'OneDrive',
  pluginNameS3: 'S3',
  pluginNameScreenCapture: 'Capture d’écran',
  pluginNameTransloaditStorage: 'Transloadit Storage',
  pluginNameUnsplash: 'Unsplash',
  pluginNameUrl: 'Lien',
  pluginNameWebdav: 'WebDAV',
  pluginNameZoom: 'Zoom',
  pluginWebdavInputLabel:
    'URL WebDAV d’un fichier (par exemple depuis ownCloud ou Nextcloud)',
  poweredBy: 'Propulsé par %{uppy}',
  processingXFiles: {
    '0': 'Traitement de %{smart_count} fichier',
    '1': 'Traitement de %{smart_count} fichiers',
  },
  recording: 'Enregistrement',
  recordingLength: 'Durée d’enregistrement %{recording_length}',
  recordingStoppedMaxSize:
    'L’enregistrement s’est arrété car la taille du fichier dépasse la limite',
  recordVideoBtn: 'Enregistrer une vidéo',
  recoveredAllFiles:
    'Nous avons restauré tous les fichiers. Vous pouvez maintenant reprendre le téléversement.',
  recoveredXFiles: {
    '0': 'Nous n’avons pas pu récupérer entièrement 1 fichier. Veuillez le resélectionner et reprendre le téléversement.',
    '1': 'Nous n’avons pas pu récupérer entièrement %{smart_count} fichiers. Veuillez les resélectionner et reprendre le téléversement.',
  },
  removeFile: 'Effacer le fichier',
  removeFileWithFilename: 'Effacer le fichier %{file}',
  renameOrMove: 'Renommer ou déplacer…',
  renameOrMovePrompt: 'Nouveau nom, ou chemin relatif au dossier racine :',
  renameOrMoveTitle: 'Renommer ou déplacer "%{name}"',
  resetFilter: 'Réinitialiser filtre',
  resetSearch: 'Réinitialiser la recherche',
  resume: 'Reprendre',
  resumeAllUploads: 'Reprendre tous les téléversements',
  resumeUpload: 'Reprendre le téléversement',
  resumeUploadWithFilename: 'Reprendre le téléversement de %{file}',
  retry: 'Réessayer',
  retryUpload: 'Réessayer le téléversement',
  reSelect: 'Resélectionner',
  revert: 'Réinitialiser',
  rotate: 'Pivoter de 90°',
  s3AlreadyExists: 'Un fichier ou un dossier portant ce nom existe déjà',
  s3Conflict:
    'Le fichier a été modifié pendant son déplacement. Actualisez le dossier et réessayez',
  s3DestinationMustBeFile:
    'La destination d’un fichier doit être un chemin de fichier',
  s3FileTooLargeToMove:
    'Les fichiers de plus de 5 Go ne peuvent pas être déplacés ni renommés ici',
  s3FolderIntoItself: 'Un dossier ne peut pas être déplacé dans lui-même',
  s3FolderMoveNotSupported:
    'Les dossiers doivent être déplacés élément par élément',
  s3FolderNotEmpty: 'Le dossier n’est pas vide',
  s3InvalidGrant: 'Votre accès à ce stockage n’a pas pu être vérifié',
  s3InvalidName: 'Ce nom n’est pas autorisé',
  s3NotConfigured: 'Ce stockage n’est pas disponible',
  s3NotFound: 'Le fichier ou le dossier n’existe plus',
  s3OutsideAllowedFolder:
    'Ce chemin se trouve en dehors du dossier auquel vous avez accès',
  s3ReadOnlySession: 'Votre session est en lecture seule',
  s3RequestFailed: 'La requête de stockage a échoué',
  s3SelectedInOtherSession:
    'Ce fichier a été sélectionné dans une autre session de stockage. Reconnectez-vous et sélectionnez-le à nouveau',
  save: 'Sauvegarder',
  saveChanges: 'Sauvegarder les modifications',
  search: 'Rechercher',
  searchImages: 'Rechercher des images',
  selectX: {
    '0': 'Sélectionner %{smart_count}',
    '1': 'Sélectionner %{smart_count}',
  },
  sessionRestored: 'Session restaurée',
  sharedWithMe: 'Partagés avec moi',
  showErrorDetails: 'Afficher les détails de l’erreur',
  signInWithGoogle: 'Se connecter avec Google',
  smartCdnUrlPrompt: 'URL Smart CDN :',
  smile: 'Souriez !',
  startAudioRecording: 'Commencer l’enregistrement audio',
  startCapturing: 'Commencer la capture d’écran',
  startRecording: 'Commencer l’enregistrement vidéo',
  stopAudioRecording: 'Arrêter l’enregistrement audio',
  stopCapturing: 'Arrêter la capture d’écran',
  stopRecording: 'Arrêter l’enregistrement vidéo',
  storageNotConnected:
    'Connectez-vous à Transloadit Storage avant de téléverser',
  storing: 'Stockage…',
  streamActive: 'Stream actif',
  streamPassive: 'Stream passif',
  submitRecordedFile: 'Envoyer la vidéo enregistrée',
  takePicture: 'Prendre une photo',
  takePictureBtn: 'Prendre une photo',
  takeScreenshot: 'Prendre une capture d’écran',
  unnamed: 'Sans nom',
  upload: 'Téléverser',
  uploadComplete: 'Téléversement terminé',
  uploadFailed: 'Le téléversement a échoué',
  uploadFiles: 'Téléverser des fichiers',
  uploadFolderLoading:
    'Attendez la fin du chargement du dossier, puis réessayez',
  uploadPaused: 'Téléversement mis en pause',
  uploadQueuedElsewhere:
    'Téléversez ou retirez d’abord les fichiers en attente : ils sont destinés à un autre dossier',
  uploadStalled:
    'Téléversement bloqué depuis %{seconds} secondes. Il est peut-être nécessaire de recommencer l’opération.',
  uploadXFiles: {
    '0': 'Téléverser %{smart_count} fichier',
    '1': 'Téléverser %{smart_count} fichiers',
  },
  uploadXNewFiles: {
    '0': 'Téléverser +%{smart_count} fichier',
    '1': 'Téléverser +%{smart_count} fichiers',
  },
  uploading: 'Téléversement en cours',
  uploadingXFiles: {
    '0': 'Téléversement de %{smart_count} fichier',
    '1': 'Téléversement de %{smart_count} fichiers',
  },
  webdavCannotConnect: 'Impossible de se connecter au serveur',
  webdavInvalidUrl: 'Saisissez une URL WebDAV valide',
  webdavLoginFailed:
    'Le serveur WebDAV a refusé la connexion. Vérifiez l’URL et le mot de passe',
  xFilesSelected: {
    '0': '%{smart_count} fichier sélectionné',
    '1': '%{smart_count} fichiers sélectionnés',
  },
  xMoreFilesAdded: {
    '0': '%{smart_count} autre fichier ajouté',
    '1': '%{smart_count} autres fichiers ajoutés',
  },
  xTimeLeft: '%{time} restantes',
  youCanOnlyUploadFileTypes: 'Vous pouvez seulement téléverser: %{types}',
  youCanOnlyUploadX: {
    '0': 'Vous pouvez seulement téléverser %{smart_count} fichier',
    '1': 'Vous pouvez seulement téléverser %{smart_count} fichiers',
  },
  youHaveToAtLeastSelectX: {
    '0': 'Vous devez sélectionner au moins %{smart_count} fichier',
    '1': 'Vous devez sélectionner au moins %{smart_count} fichiers',
  },
  zoomIn: 'Zoom avant',
  zoomOut: 'Zoom arrière',
}

// @ts-expect-error untyped
if (typeof Uppy !== 'undefined') {
  // @ts-expect-error untyped
  globalThis.Uppy.locales.fr_FR = fr_FR
}

export default fr_FR
