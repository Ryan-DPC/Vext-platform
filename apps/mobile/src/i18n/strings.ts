export type Language = 'fr' | 'en';

const fr = {
  locale: 'fr-FR',
  common: {
    cancel: 'Annuler',
    back: 'Retour'
  },
  app: {
    loading: 'Chargement de VEXT...'
  },
  tabs: {
    social: 'Social',
    auth: 'Authentificateur',
    settings: 'Réglages'
  },
  presence: {
    online: 'En ligne',
    offline: 'Hors ligne',
    inGame: (game: string) => `En jeu : ${game}`
  },
  social: {
    friends: 'Amis',
    requests: 'Demandes',
    groups: 'Groupes',
    filterFriends: 'Filtrer mes amis...',
    filterGroups: 'Filtrer mes groupes...',
    addFriend: 'Ajouter un ami',
    newGroup: 'Nouveau groupe',
    loadError: 'Impossible de charger le social.',
    requestAccepted: "Demande d'ami acceptée !",
    acceptError: "Erreur lors de l'acceptation.",
    requestDeclined: 'Demande refusée.',
    declineError: 'Erreur lors du refus.',
    requestSentTo: (name: string) => `Demande envoyée à ${name}`,
    sendError: "Impossible d'envoyer la demande.",
    groupCreated: 'Groupe créé avec succès.',
    groupCreateError: 'Erreur lors de la création du groupe.',
    noFriends: 'Aucun ami trouvé',
    noFriendsHint: "Touchez l'icône d'ajout pour rechercher des joueurs VEXT.",
    noRequests: 'Aucune demande en attente',
    wantsToAdd: 'Souhaite vous ajouter',
    noGroups: 'Aucun groupe',
    noGroupsHint: 'Touchez + pour créer un groupe avec vos amis.',
    members: (n: number) => `${n} membre${n > 1 ? 's' : ''}`,
    searchPlaceholder: 'Rechercher Pseudo#1234...',
    noPlayers: 'Aucun joueur trouvé',
    findPlayer: 'Rechercher un joueur',
    findPlayerHint: "Tapez un pseudo VEXT pour lui envoyer une demande d'ami.",
    sent: 'Envoyée',
    add: 'Ajouter',
    createGroupTitle: 'Créer un groupe',
    groupName: 'Nom du groupe',
    groupDescription: 'Description (optionnel)',
    create: 'Créer'
  },
  auth: {
    scanQr: 'Scanner QR',
    code: 'Code',
    codeError: 'Impossible de générer un code.',
    notVextQr: "Ce QR code n'est pas un QR code de connexion VEXT.",
    invalidQr: 'QR code invalide ou expiré.',
    approved: 'Connexion approuvée ! Votre appareil est maintenant connecté.',
    approveError: 'Impossible de valider la connexion.',
    declined: 'Demande de connexion refusée.',
    revoked: 'Code révoqué.',
    revokeError: 'Erreur lors de la révocation.',
    cameraRequired: 'Accès à la caméra requis',
    cameraDescription:
      'Autorisez la caméra pour scanner le QR code affiché sur le launcher PC VEXT.',
    openSettings: 'Ouvrir les réglages',
    allowCamera: 'Autoriser la caméra',
    useCodeInstead: 'Utiliser un code à la place',
    readingSession: 'Lecture de la session...',
    copied: '✓ Code copié',
    tapToCopy: 'Touchez pour copier',
    expired: 'Code expiré',
    codeHelp: 'Entrez ce code dans le launcher PC.',
    newCode: 'Nouveau code',
    revoke: 'Révoquer',
    torch: 'Lampe torche',
    connectTitle: 'Se connecter sur PC',
    steps: [
      'Ouvrez le launcher VEXT sur votre PC.',
      'Choisissez la connexion avec le mobile.',
      'Visez le QR code affiché avec la caméra.'
    ],
    expiredShort: 'Expiré',
    generateCode: 'Générer un code',
    codeIdle: 'Générez un code à usage unique, puis saisissez-le dans le launcher PC.'
  },
  approval: {
    title: 'Autoriser la connexion ?',
    subtitle: "Un appareil demande l'accès à votre compte VEXT.",
    device: 'Appareil',
    platform: 'Plateforme',
    ip: 'Adresse IP',
    code: 'Code',
    notice: "N'approuvez cette demande que si vous êtes bien à l'origine de cette connexion.",
    approve: 'Autoriser la connexion',
    decline: 'Refuser',
    matchCode: 'Vérifiez que ce code correspond à celui affiché sur votre PC.',
    expiresIn: (s: number) => `Expire dans ${s} s`,
    expired: 'Demande de connexion expirée.'
  },
  chat: {
    empty: 'Démarrez la conversation !',
    placeholder: 'Message',
    send: 'Envoyer',
    today: "Aujourd'hui",
    yesterday: 'Hier'
  },
  settings: {
    verifiedAccount: 'Compte VEXT vérifié',
    level: (n: number) => `Niv. ${n}`,
    games: 'Jeux',
    wallet: 'Portefeuille',
    balance: 'Solde',
    tokens: 'Jetons VTX',
    app: 'Application',
    theme: 'Thème',
    dark: 'Sombre',
    light: 'Clair',
    language: 'Langue',
    version: 'Version',
    logout: 'Se déconnecter'
  },
  login: {
    subtitle: 'Connectez-vous pour valider vos connexions et retrouver vos amis.',
    identifier: 'Identifiant ou e-mail',
    identifierPlaceholder: 'Pseudo#1234 ou email@vext.io',
    password: 'Mot de passe',
    missingFields: 'Veuillez remplir votre identifiant et mot de passe.',
    verifyWithEmail:
      "Votre e-mail n'est pas encore vérifié. Connectez-vous avec votre adresse e-mail pour saisir le code reçu.",
    failed: 'Échec de connexion.',
    submit: 'Se connecter',
    newHere: 'Nouveau sur VEXT ? ',
    createAccount: 'Créer un compte',
    showPassword: 'Afficher le mot de passe',
    hidePassword: 'Masquer le mot de passe'
  },
  register: {
    title: 'Créer un compte',
    subtitle: 'Rejoignez la plateforme sociale VEXT.',
    emailPlaceholder: 'joueur@vext.io',
    usernameTag: 'Pseudo & Tag',
    username: 'Pseudo',
    email: 'Adresse e-mail',
    passwordPlaceholder: 'Minimum 6 caractères',
    usernameError: 'Le pseudo doit contenir entre 2 et 32 caractères.',
    tagError: 'Le tag doit comporter 3 ou 4 caractères alphanumériques (ex: 1234).',
    emailError: 'Veuillez saisir une adresse e-mail valide.',
    passwordError: 'Le mot de passe doit contenir au moins 6 caractères.',
    failed: 'Erreur lors de la création du compte.',
    submit: 'Créer mon compte',
    backToLogin: 'Retour à la connexion'
  },
  verify: {
    title: 'Vérification e-mail',
    subtitle: 'Entrez le code à 6 chiffres envoyé à',
    needSixDigits: 'Veuillez saisir les 6 chiffres du code.',
    invalid: 'Code invalide ou expiré.',
    resent: 'Nouveau code envoyé.',
    resendError: 'Impossible de renvoyer le code.',
    submit: 'Valider le code',
    resendIn: (s: number) => `Renvoyer un code (${s}s)`,
    resend: 'Renvoyer un nouveau code',
    digit: (n: number) => `Chiffre ${n}`
  }
};

export type Strings = typeof fr;

const en: Strings = {
  locale: 'en-US',
  common: {
    cancel: 'Cancel',
    back: 'Back'
  },
  app: {
    loading: 'Loading VEXT...'
  },
  tabs: {
    social: 'Social',
    auth: 'Authenticator',
    settings: 'Settings'
  },
  presence: {
    online: 'Online',
    offline: 'Offline',
    inGame: (game: string) => `Playing ${game}`
  },
  social: {
    friends: 'Friends',
    requests: 'Requests',
    groups: 'Groups',
    filterFriends: 'Filter friends...',
    filterGroups: 'Filter groups...',
    addFriend: 'Add a friend',
    newGroup: 'New group',
    loadError: 'Could not load your social data.',
    requestAccepted: 'Friend request accepted!',
    acceptError: 'Could not accept the request.',
    requestDeclined: 'Request declined.',
    declineError: 'Could not decline the request.',
    requestSentTo: (name: string) => `Request sent to ${name}`,
    sendError: 'Could not send the request.',
    groupCreated: 'Group created.',
    groupCreateError: 'Could not create the group.',
    noFriends: 'No friends found',
    noFriendsHint: 'Tap the add icon to search for VEXT players.',
    noRequests: 'No pending requests',
    wantsToAdd: 'Wants to add you',
    noGroups: 'No groups',
    noGroupsHint: 'Tap + to create a group with your friends.',
    members: (n: number) => `${n} member${n > 1 ? 's' : ''}`,
    searchPlaceholder: 'Search Username#1234...',
    noPlayers: 'No players found',
    findPlayer: 'Find a player',
    findPlayerHint: 'Type a VEXT username to send them a friend request.',
    sent: 'Sent',
    add: 'Add',
    createGroupTitle: 'Create a group',
    groupName: 'Group name',
    groupDescription: 'Description (optional)',
    create: 'Create'
  },
  auth: {
    scanQr: 'Scan QR',
    code: 'Code',
    codeError: 'Could not generate a code.',
    notVextQr: 'This is not a VEXT sign-in QR code.',
    invalidQr: 'Invalid or expired QR code.',
    approved: 'Sign-in approved! Your device is now connected.',
    approveError: 'Could not approve the sign-in.',
    declined: 'Sign-in request declined.',
    revoked: 'Code revoked.',
    revokeError: 'Could not revoke the code.',
    cameraRequired: 'Camera access required',
    cameraDescription: 'Allow the camera to scan the QR code shown in the VEXT PC launcher.',
    openSettings: 'Open Settings',
    allowCamera: 'Allow camera',
    useCodeInstead: 'Use a code instead',
    readingSession: 'Reading session...',
    copied: '✓ Code copied',
    tapToCopy: 'Tap to copy',
    expired: 'Code expired',
    codeHelp: 'Enter this code in the PC launcher.',
    newCode: 'New code',
    revoke: 'Revoke',
    torch: 'Flashlight',
    connectTitle: 'Sign in on PC',
    steps: [
      'Open the VEXT launcher on your PC.',
      'Choose to sign in with your phone.',
      'Point the camera at the QR code shown.'
    ],
    expiredShort: 'Expired',
    generateCode: 'Generate a code',
    codeIdle: 'Generate a one-time code, then enter it in the PC launcher.'
  },
  approval: {
    title: 'Allow this sign-in?',
    subtitle: 'A device is requesting access to your VEXT account.',
    device: 'Device',
    platform: 'Platform',
    ip: 'IP address',
    code: 'Code',
    notice: 'Only approve this request if you started this sign-in yourself.',
    approve: 'Allow sign-in',
    decline: 'Decline',
    matchCode: 'Check that this code matches the one shown on your PC.',
    expiresIn: (s: number) => `Expires in ${s} s`,
    expired: 'Sign-in request expired.'
  },
  chat: {
    empty: 'Start the conversation!',
    placeholder: 'Message',
    send: 'Send',
    today: 'Today',
    yesterday: 'Yesterday'
  },
  settings: {
    verifiedAccount: 'Verified VEXT account',
    level: (n: number) => `Lvl ${n}`,
    games: 'Games',
    wallet: 'Wallet',
    balance: 'Balance',
    tokens: 'VTX tokens',
    app: 'App',
    theme: 'Theme',
    dark: 'Dark',
    light: 'Light',
    language: 'Language',
    version: 'Version',
    logout: 'Log out'
  },
  login: {
    subtitle: 'Sign in to approve logins and keep up with your friends.',
    identifier: 'Username or email',
    identifierPlaceholder: 'Username#1234 or email@vext.io',
    password: 'Password',
    missingFields: 'Please enter your username and password.',
    verifyWithEmail:
      'Your e-mail is not verified yet. Sign in with your e-mail address to enter the code you received.',
    failed: 'Sign-in failed.',
    submit: 'Sign in',
    newHere: 'New to VEXT? ',
    createAccount: 'Create an account',
    showPassword: 'Show password',
    hidePassword: 'Hide password'
  },
  register: {
    title: 'Create an account',
    subtitle: 'Join the VEXT social platform.',
    emailPlaceholder: 'player@vext.io',
    usernameTag: 'Username & Tag',
    username: 'Username',
    email: 'Email address',
    passwordPlaceholder: 'At least 6 characters',
    usernameError: 'Your username must be 2 to 32 characters long.',
    tagError: 'The tag must be 3 or 4 letters or digits (e.g. 1234).',
    emailError: 'Please enter a valid email address.',
    passwordError: 'Your password must be at least 6 characters long.',
    failed: 'Could not create the account.',
    submit: 'Create my account',
    backToLogin: 'Back to sign in'
  },
  verify: {
    title: 'Email verification',
    subtitle: 'Enter the 6-digit code sent to',
    needSixDigits: 'Please enter all 6 digits.',
    invalid: 'Invalid or expired code.',
    resent: 'New code sent.',
    resendError: 'Could not resend the code.',
    submit: 'Verify code',
    resendIn: (s: number) => `Resend code (${s}s)`,
    resend: 'Send a new code',
    digit: (n: number) => `Digit ${n}`
  }
};

export const strings: Record<Language, Strings> = { fr, en };
