import { createI18n } from 'vue-i18n'

export const messages = {
    English: {
        settings: {
            title: '{tab} SETTINGS',
            tabs: {
                Account: 'Account',
                Profile: 'Profile',
                Application: 'Application',
                Storage: 'Storage',
                Integrations: 'Integrations',
                Security: 'Security',
                Notifications: 'Notifications',
                Appearance: 'Appearance',
                Updates: 'Updates'
            },
            account: {
                username: 'Username',
                email: 'Email',
                current_password: 'Current password (required to change your email)',
                language: 'Language',
                bio: 'Bio',
                social_links: 'Social Links',
                twitter: 'Twitter',
                discord: 'Discord',
                website: 'Website'
            },
            security: {
                current_password: 'Current Password',
                new_password: 'New Password',
                confirm_password: 'Confirm Password',
                update_btn: 'UPDATE PASSWORD',
                description: 'Update your password to keep your account secure.',
                missing_fields: 'Please fill in all three fields.',
                too_short: 'The new password must be at least 8 characters long.',
                mismatch: "The new passwords don't match.",
                same_as_current: 'The new password must be different from the current one.',
                wrong_current: 'The current password is incorrect.',
                too_many_attempts: 'Too many attempts. Try again in a few minutes.',
                failed: "Couldn't change the password. Try again.",
                success: 'Your password has been changed.'
            },
            notifications: {
                section_title: 'Notification Preferences',
                email_updates: 'Email Updates',
                email_updates_desc: 'Receive important account and security updates by email.',
                push_notifications: 'Desktop Notifications',
                push_notifications_desc: 'Show notifications for friend requests, messages and downloads.',
                marketing_emails: 'News & Promotions',
                marketing_emails_desc: 'Receive news about new games, events and VEXT offers.'
            },
            appearance: {
                display_mode: 'Display Mode',
                dark_mode: 'Dark Mode',
                dark_mode_desc: 'Toggle between Light and Dark interface.',
                themes: 'Themes',
                community_plugins: 'Community Plugins',
                no_plugins: 'No plugins installed.',
                install_plugin: '+ Install Plugin',
                remove: 'Remove'
            },
            updates: {
                client_name: 'VEXT Gaming Client',
                channel: 'Stable Channel (VEXT)',
                checking: 'Checking for updates...',
                available: 'New version {version} available!',
                downloading: 'Downloading update ({progress}%)...',
                error_default: 'Unable to check for updates.',
                up_to_date: 'Your VEXT client is up to date.',
                release_notes: 'Release notes:',
                check_btn: 'Check for updates',
                install_btn: 'Install v{version}'
            },
            save_btn: 'SAVE CHANGES',
            saving: 'SAVING...'
        },
        social: {
            title: 'Social Hub',
            me: 'Me',
            fallbackFriend: 'Friend',
            filterPlaceholder: 'Filter...',
            addFriend: 'Add a friend',
            usernameTagPlaceholder: 'Username#TAG',
            sendFriendRequest: 'Send friend request',
            wantsToBeFriends: 'Wants to be friends',
            common: {
                cancel: 'Cancel',
                close: 'Close'
            },
            tabs: {
                friends: 'Friends',
                requests: 'Requests',
                groups: 'Groups'
            },
            status: {
                online: 'Online',
                offline: 'Offline',
                inGameShort: 'In game',
                reconnecting: 'Reconnecting…',
                invisible: 'Invisible',
                invisibleHint: 'Your friends see you offline',
                onlineHint: 'Your friends see you online',
                changeFailed: 'Could not change your status',
                inGame: 'Playing {game}'
            },
            actions: {
                message: 'Message',
                invite: 'Invite',
                removeFriend: 'Remove friend',
                viewProfile: 'View profile',
                accept: 'Accept',
                decline: 'Decline'
            },
            empty: {
                noFriends: 'No friends yet',
                noRequests: 'No pending requests',
                noGroupsTitle: 'No groups yet',
                noGroupsSubtitle: 'Create your first group to collaborate with friends',
                selectGroupTitle: 'Select a group',
                selectGroupSubtitle: 'Choose a group to start chatting',
                selectConversationTitle: 'Select a conversation',
                selectConversationSubtitle: 'Choose a friend from the list to start chatting or invite them to a game.'
            },
            groups: {
                newGroup: 'New Group',
                active: 'Active',
                membersCountOne: '{count} member',
                membersCountMany: '{count} members',
                membersTitle: 'Members',
                owner: 'Owner',
                youLabel: '(you)',
                invitePlaceholder: 'Add a friend…',
                noInvitableFriends: 'No friends to add',
                inviteAction: 'Add to group',
                deleteGroup: 'Delete group',
                leaveGroup: 'Leave group'
            },
            chat: {
                imagePreviewAlt: 'Preview',
                removeImage: 'Remove image',
                recording: 'Recording… {duration} / 2:00',
                sendVoice: 'Send voice message',
                sendImage: 'Send an image',
                stickersAndEmojis: 'Stickers & Emojis',
                captionPlaceholder: 'Add a caption...',
                messagePlaceholder: 'Type a message...',
                voiceMessage: 'Voice message',
                sendMessage: 'Send',
                typingOne: '{name} is typing...',
                typingTwo: '{first} and {second} are typing...',
                typingMany: '{first} and {count} others are typing...'
            },
            createGroupModal: {
                title: 'Create New Group',
                nameLabel: 'Group Name',
                namePlaceholder: 'Enter group name',
                descriptionLabel: 'Description (optional)',
                descriptionPlaceholder: "What's this group about?",
                submit: 'Create Group'
            },
            confirm: {
                removeFriendTitle: 'Remove friend',
                removeFriendMessage: 'Remove {username} from your friends?',
                removeFriendConfirm: 'Remove',
                leaveGroupTitle: 'Leave group',
                leaveGroupMessage: 'Leave group {name}?',
                leaveGroupConfirm: 'Leave',
                deleteGroupTitle: 'Delete group',
                deleteGroupMessage: 'Permanently delete {name} and its messages?',
                deleteGroupConfirm: 'Delete'
            },
            invite: {
                message: '🎮 Join me on {game}!',
                notInGame: 'Launch a game to invite your friends',
                toGame: 'Invite to {game}'
            },
            toasts: {
                inviteSent: 'Invite sent to {name}',
                requestAccepted: 'Friend request accepted',
                acceptError: 'Error accepting request',
                requestRejected: 'Friend request declined',
                rejectError: 'Error declining request',
                requestSent: 'Friend request sent to {name}',
                sendRequestError: 'Failed to send friend request',
                groupNameRequired: 'Group name is required',
                groupCreated: 'Group created successfully',
                groupCreateError: 'Failed to create group',
                friendRemoved: '{name} was removed from your friends',
                removeFriendError: 'Could not remove friend',
                memberAdded: '{name} was added to the group',
                inviteLinkSent: 'Invitation link sent to {name} via message',
                addMemberError: 'Could not add member',
                leftGroup: 'You left {name}',
                leaveGroupError: 'Could not leave group',
                groupDeleted: '{name} was deleted',
                deleteGroupError: 'Could not delete group'
            },
            groupInvite: {
                cardTitle: 'Group invitation',
                openLink: 'Open invitation',
                pageTitle: 'Group invitation',
                loading: 'Loading invitation...',
                invitedBy: 'Invited by {username}',
                memberCount: '{count} member | {count} members',
                accept: 'Accept',
                decline: 'Decline',
                accepting: 'Joining...',
                declining: 'Declining...',
                acceptedTitle: 'Invitation accepted',
                acceptedDesc: 'You are now a member of {name}.',
                declinedTitle: 'Invitation declined',
                declinedDesc: 'You declined the invitation to join {name}.',
                expiredTitle: 'Invitation expired',
                expiredDesc: 'This invitation link is no longer valid.',
                deletedTitle: 'Group unavailable',
                deletedDesc: 'This group has been deleted or is no longer available.',
                inviterNote: "Waiting for the recipient's response.",
                openGroup: 'Open group',
                backToSocial: 'Back to Social',
                loadError: 'Unable to load this group invitation.',
                actionError: 'Unable to process this invitation.',
                sentBadge: 'Invite sent'
            }
        }
    },
    French: {
        settings: {
            title: 'PARAMÈTRES {tab}',
            tabs: {
                Account: 'Compte',
                Profile: 'Profil',
                Application: 'Application',
                Storage: 'Stockage',
                Integrations: 'Intégrations',
                Security: 'Sécurité',
                Notifications: 'Notifications',
                Appearance: 'Apparence',
                Updates: 'Mises à jour'
            },
            account: {
                username: 'Nom d\'utilisateur',
                email: 'Email',
                current_password: 'Mot de passe actuel (requis pour changer d\'e-mail)',
                language: 'Langue',
                bio: 'Biographie',
                social_links: 'Réseaux Sociaux',
                twitter: 'Twitter',
                discord: 'Discord',
                website: 'Site Web'
            },
            security: {
                current_password: 'Mot de passe actuel',
                new_password: 'Nouveau mot de passe',
                confirm_password: 'Confirmer le mot de passe',
                update_btn: 'METTRE À JOUR',
                description: 'Mettez à jour votre mot de passe pour sécuriser votre compte.',
                missing_fields: 'Veuillez remplir les trois champs.',
                too_short: 'Le nouveau mot de passe doit comporter au moins 8 caractères.',
                mismatch: 'Les deux nouveaux mots de passe ne correspondent pas.',
                same_as_current: "Le nouveau mot de passe doit être différent de l'actuel.",
                wrong_current: 'Le mot de passe actuel est incorrect.',
                too_many_attempts: 'Trop de tentatives. Réessayez dans quelques minutes.',
                failed: 'Impossible de changer le mot de passe. Réessayez.',
                success: 'Votre mot de passe a été modifié.'
            },
            notifications: {
                section_title: 'Préférences de notifications',
                email_updates: 'Mises à jour par email',
                email_updates_desc: 'Recevoir les alertes importantes de compte et sécurité par email.',
                push_notifications: 'Notifications bureau',
                push_notifications_desc: 'Afficher les notifications pour les demandes d\'amis, messages et téléchargements.',
                marketing_emails: 'Actualités & Offres',
                marketing_emails_desc: 'Recevoir les nouveautés sur les jeux, événements et offres VEXT.'
            },
            appearance: {
                display_mode: 'Mode d\'affichage',
                dark_mode: 'Mode Sombre',
                dark_mode_desc: 'Basculer entre l\'interface claire et sombre.',
                themes: 'Thèmes',
                community_plugins: 'Plugins Communautaires',
                no_plugins: 'Aucun plugin installé.',
                install_plugin: '+ Installer un plugin',
                remove: 'Supprimer'
            },
            updates: {
                client_name: 'Client Gaming VEXT',
                channel: 'Canal Stable (VEXT)',
                checking: 'Recherche de mises à jour en cours...',
                available: 'Nouvelle version {version} disponible !',
                downloading: 'Téléchargement en cours ({progress}%)...',
                error_default: 'Impossible de vérifier les mises à jour.',
                up_to_date: 'Votre client VEXT est à jour.',
                release_notes: 'Notes de version :',
                check_btn: 'Rechercher des mises à jour',
                install_btn: 'Installer v{version}'
            },
            save_btn: 'ENREGISTRER',
            saving: 'ENREGISTREMENT...'
        },
        social: {
            title: 'Social Hub',
            me: 'Moi',
            fallbackFriend: 'Ami',
            filterPlaceholder: 'Filtrer...',
            addFriend: 'Ajouter un ami',
            usernameTagPlaceholder: 'Pseudo#TAG',
            sendFriendRequest: "Envoyer la demande d'ami",
            wantsToBeFriends: 'Souhaite vous ajouter',
            common: {
                cancel: 'Annuler',
                close: 'Fermer'
            },
            tabs: {
                friends: 'Amis',
                requests: 'Demandes',
                groups: 'Groupes'
            },
            status: {
                online: 'En ligne',
                offline: 'Hors ligne',
                inGameShort: 'En jeu',
                reconnecting: 'Reconnexion…',
                invisible: 'Invisible',
                invisibleHint: 'Tes amis te voient hors ligne',
                onlineHint: 'Tes amis te voient en ligne',
                changeFailed: 'Impossible de changer ton statut',
                inGame: 'En jeu : {game}'
            },
            actions: {
                message: 'Message',
                invite: 'Inviter',
                removeFriend: 'Retirer des amis',
                viewProfile: 'Afficher le profil',
                accept: 'Accepter',
                decline: 'Refuser'
            },
            empty: {
                noFriends: 'Aucun ami pour le moment',
                noRequests: 'Aucune demande en attente',
                noGroupsTitle: 'Aucun groupe pour le moment',
                noGroupsSubtitle: 'Créez votre premier groupe pour discuter avec vos amis',
                selectGroupTitle: 'Sélectionnez un groupe',
                selectGroupSubtitle: 'Choisissez un groupe pour commencer à discuter',
                selectConversationTitle: 'Sélectionnez une conversation',
                selectConversationSubtitle: 'Choisissez un ami dans la liste pour discuter ou l’inviter dans une partie.'
            },
            groups: {
                newGroup: 'Nouveau groupe',
                active: 'Actif',
                membersCountOne: '{count} membre',
                membersCountMany: '{count} membres',
                membersTitle: 'Membres',
                owner: 'Propriétaire',
                youLabel: '(vous)',
                invitePlaceholder: 'Ajouter un ami…',
                noInvitableFriends: 'Aucun ami à ajouter',
                inviteAction: 'Ajouter au groupe',
                deleteGroup: 'Supprimer le groupe',
                leaveGroup: 'Quitter le groupe'
            },
            chat: {
                imagePreviewAlt: 'Aperçu',
                removeImage: "Retirer l'image",
                recording: 'Enregistrement… {duration} / 2:00',
                sendVoice: 'Envoyer le message vocal',
                sendImage: 'Envoyer une image',
                stickersAndEmojis: 'Stickers et Emojis',
                captionPlaceholder: 'Ajouter une légende...',
                messagePlaceholder: 'Écrire un message...',
                voiceMessage: 'Message vocal',
                sendMessage: 'Envoyer',
                typingOne: '{name} est en train d’écrire...',
                typingTwo: '{first} et {second} sont en train d’écrire...',
                typingMany: '{first} et {count} autres personnes écrivent...'
            },
            createGroupModal: {
                title: 'Créer un nouveau groupe',
                nameLabel: 'Nom du groupe',
                namePlaceholder: 'Nom du groupe',
                descriptionLabel: 'Description (optionnel)',
                descriptionPlaceholder: 'De quoi parle ce groupe ?',
                submit: 'Créer le groupe'
            },
            confirm: {
                removeFriendTitle: 'Retirer un ami',
                removeFriendMessage: 'Retirer {username} de vos amis ?',
                removeFriendConfirm: 'Retirer',
                leaveGroupTitle: 'Quitter le groupe',
                leaveGroupMessage: 'Quitter le groupe {name} ?',
                leaveGroupConfirm: 'Quitter',
                deleteGroupTitle: 'Supprimer le groupe',
                deleteGroupMessage: 'Supprimer définitivement {name} et ses messages ?',
                deleteGroupConfirm: 'Supprimer'
            },
            invite: {
                message: '🎮 Rejoins-moi sur {game} !',
                notInGame: 'Lance un jeu pour inviter tes amis',
                toGame: 'Inviter sur {game}'
            },
            toasts: {
                inviteSent: 'Invitation envoyée à {name}',
                requestAccepted: "Demande d'ami acceptée",
                acceptError: "Erreur lors de l'acceptation",
                requestRejected: "Demande d'ami refusée",
                rejectError: 'Erreur lors du refus',
                requestSent: "Demande d'ami envoyée à {name}",
                sendRequestError: "Impossible d'envoyer la demande d'ami",
                groupNameRequired: 'Le nom du groupe est requis',
                groupCreated: 'Groupe créé avec succès',
                groupCreateError: 'Impossible de créer le groupe',
                friendRemoved: '{name} a été retiré de vos amis',
                removeFriendError: 'Impossible de retirer cet ami',
                memberAdded: '{name} a été ajouté au groupe',
                inviteLinkSent: "Lien d'invitation envoyé à {name} par message",
                addMemberError: "Impossible d'ajouter ce membre",
                leftGroup: 'Vous avez quitté {name}',
                leaveGroupError: 'Impossible de quitter le groupe',
                groupDeleted: '{name} a été supprimé',
                deleteGroupError: 'Impossible de supprimer le groupe'
            },
            groupInvite: {
                cardTitle: 'Invitation à un groupe',
                openLink: "Ouvrir l'invitation",
                pageTitle: 'Invitation à un groupe',
                loading: "Chargement de l'invitation...",
                invitedBy: 'Invité par {username}',
                memberCount: '{count} membre | {count} membres',
                accept: 'Accepter',
                decline: 'Refuser',
                accepting: 'Adhésion...',
                declining: 'Refus...',
                acceptedTitle: 'Invitation acceptée',
                acceptedDesc: 'Vous êtes maintenant membre de {name}.',
                declinedTitle: 'Invitation refusée',
                declinedDesc: "Vous avez refusé l'invitation à rejoindre {name}.",
                expiredTitle: 'Invitation expirée',
                expiredDesc: "Ce lien d'invitation n'est plus valide.",
                deletedTitle: 'Groupe introuvable',
                deletedDesc: "Ce groupe a été supprimé ou n'est plus disponible.",
                inviterNote: 'En attente de la réponse du destinataire.',
                openGroup: 'Ouvrir le groupe',
                backToSocial: 'Retour au Social',
                loadError: "Impossible de charger cette invitation de groupe.",
                actionError: 'Impossible de traiter cette invitation.',
                sentBadge: 'Invitation envoyée'
            }
        }
    },
    Spanish: {
        settings: {
            title: 'AJUSTES DE {tab}',
            tabs: {
                Account: 'Cuenta',
                Profile: 'Perfil',
                Application: 'Aplicación',
                Storage: 'Almacenamiento',
                Integrations: 'Integraciones',
                Security: 'Seguridad',
                Notifications: 'Notificaciones',
                Appearance: 'Apariencia',
                Updates: 'Actualizaciones'
            },
            account: {
                username: 'Nombre de usuario',
                email: 'Correo electrónico',
                current_password: 'Contraseña actual (necesaria para cambiar el correo)',
                language: 'Idioma',
                bio: 'Biografía',
                social_links: 'Redes Sociales',
                twitter: 'Twitter',
                discord: 'Discord',
                website: 'Sitio Web'
            },
            security: {
                current_password: 'Contraseña actual',
                new_password: 'Nueva contraseña',
                confirm_password: 'Confirmar contraseña',
                update_btn: 'ACTUALIZAR CONTRASEÑA',
                description: 'Actualiza tu contraseña para mantener tu cuenta segura.',
                missing_fields: 'Rellena los tres campos.',
                too_short: 'La nueva contraseña debe tener al menos 8 caracteres.',
                mismatch: 'Las nuevas contraseñas no coinciden.',
                same_as_current: 'La nueva contraseña debe ser distinta de la actual.',
                wrong_current: 'La contraseña actual es incorrecta.',
                too_many_attempts: 'Demasiados intentos. Inténtalo de nuevo en unos minutos.',
                failed: 'No se pudo cambiar la contraseña. Inténtalo de nuevo.',
                success: 'Tu contraseña ha sido cambiada.'
            },
            notifications: {
                section_title: 'Preferencias de notificaciones',
                email_updates: 'Actualizaciones por correo',
                email_updates_desc: 'Recibir alertas importantes de cuenta y seguridad por correo.',
                push_notifications: 'Notificaciones de escritorio',
                push_notifications_desc: 'Mostrar notificaciones de solicitudes de amistad, mensajes y descargas.',
                marketing_emails: 'Noticias y Ofertas',
                marketing_emails_desc: 'Recibir novedades sobre juegos, eventos y ofertas de VEXT.'
            },
            appearance: {
                display_mode: 'Modo de visualización',
                dark_mode: 'Modo Oscuro',
                dark_mode_desc: 'Alternar entre interfaz clara y oscura.',
                themes: 'Temas',
                community_plugins: 'Plugins de la comunidad',
                no_plugins: 'No hay plugins instalados.',
                install_plugin: '+ Instalar plugin',
                remove: 'Eliminar'
            },
            updates: {
                client_name: 'Cliente Gaming VEXT',
                channel: 'Canal Estable (VEXT)',
                checking: 'Buscando actualizaciones...',
                available: '¡Nueva versión {version} disponible!',
                downloading: 'Descargando actualización ({progress}%)...',
                error_default: 'No se pudieron buscar actualizaciones.',
                up_to_date: 'Tu cliente VEXT está actualizado.',
                release_notes: 'Notas de la versión:',
                check_btn: 'Buscar actualizaciones',
                install_btn: 'Instalar v{version}'
            },
            save_btn: 'GUARDAR CAMBIOS',
            saving: 'GUARDANDO...'
        },
        social: {
            title: 'Social Hub',
            me: 'Yo',
            fallbackFriend: 'Amigo',
            filterPlaceholder: 'Filtrar...',
            addFriend: 'Añadir un amigo',
            usernameTagPlaceholder: 'Usuario#TAG',
            sendFriendRequest: 'Enviar solicitud de amistad',
            wantsToBeFriends: 'Quiere ser tu amigo',
            common: {
                cancel: 'Cancelar',
                close: 'Cerrar'
            },
            tabs: {
                friends: 'Amigos',
                requests: 'Solicitudes',
                groups: 'Grupos'
            },
            status: {
                online: 'En línea',
                offline: 'Desconectado',
                inGameShort: 'En partida',
                reconnecting: 'Reconectando…',
                invisible: 'Invisible',
                invisibleHint: 'Tus amigos te ven desconectado',
                onlineHint: 'Tus amigos te ven en línea',
                changeFailed: 'No se pudo cambiar tu estado',
                inGame: 'Jugando a {game}'
            },
            actions: {
                message: 'Mensaje',
                invite: 'Invitar',
                removeFriend: 'Eliminar amigo',
                viewProfile: 'Ver perfil',
                accept: 'Aceptar',
                decline: 'Rechazar'
            },
            empty: {
                noFriends: 'Sin amigos todavía',
                noRequests: 'Sin solicitudes pendientes',
                noGroupsTitle: 'Sin grupos todavía',
                noGroupsSubtitle: 'Crea tu primer grupo para colaborar con amigos',
                selectGroupTitle: 'Selecciona un grupo',
                selectGroupSubtitle: 'Elige un grupo para empezar a chatear',
                selectConversationTitle: 'Selecciona una conversación',
                selectConversationSubtitle: 'Elige un amigo de la lista para chatear o invitarlo a una partida.'
            },
            groups: {
                newGroup: 'Nuevo grupo',
                active: 'Activo',
                membersCountOne: '{count} miembro',
                membersCountMany: '{count} miembros',
                membersTitle: 'Miembros',
                owner: 'Propietario',
                youLabel: '(tú)',
                invitePlaceholder: 'Añadir un amigo…',
                noInvitableFriends: 'No hay amigos que añadir',
                inviteAction: 'Añadir al grupo',
                deleteGroup: 'Eliminar grupo',
                leaveGroup: 'Salir del grupo'
            },
            chat: {
                imagePreviewAlt: 'Vista previa',
                removeImage: 'Quitar imagen',
                recording: 'Grabando… {duration} / 2:00',
                sendVoice: 'Enviar nota de voz',
                sendImage: 'Enviar una imagen',
                stickersAndEmojis: 'Stickers y Emojis',
                captionPlaceholder: 'Añadir un comentario...',
                messagePlaceholder: 'Escribe un mensaje...',
                voiceMessage: 'Nota de voz',
                sendMessage: 'Enviar',
                typingOne: '{name} está escribiendo...',
                typingTwo: '{first} y {second} están escribiendo...',
                typingMany: '{first} y {count} personas más están escribiendo...'
            },
            createGroupModal: {
                title: 'Crear nuevo grupo',
                nameLabel: 'Nombre del grupo',
                namePlaceholder: 'Introduce el nombre del grupo',
                descriptionLabel: 'Descripción (opcional)',
                descriptionPlaceholder: '¿De qué trata este grupo?',
                submit: 'Crear grupo'
            },
            confirm: {
                removeFriendTitle: 'Eliminar amigo',
                removeFriendMessage: '¿Eliminar a {username} de tus amigos?',
                removeFriendConfirm: 'Eliminar',
                leaveGroupTitle: 'Salir del grupo',
                leaveGroupMessage: '¿Salir del grupo {name}?',
                leaveGroupConfirm: 'Salir',
                deleteGroupTitle: 'Eliminar grupo',
                deleteGroupMessage: '¿Eliminar definitivamente {name} y sus mensajes?',
                deleteGroupConfirm: 'Eliminar'
            },
            invite: {
                message: '🎮 ¡Únete a mí en {game}!',
                notInGame: 'Inicia un juego para invitar a tus amigos',
                toGame: 'Invitar a {game}'
            },
            toasts: {
                inviteSent: 'Invitación enviada a {name}',
                requestAccepted: 'Solicitud de amistad aceptada',
                acceptError: 'Error al aceptar la solicitud',
                requestRejected: 'Solicitud de amistad rechazada',
                rejectError: 'Error al rechazar la solicitud',
                requestSent: 'Solicitud enviada a {name}',
                sendRequestError: 'No se pudo enviar la solicitud',
                groupNameRequired: 'El nombre del grupo es obligatorio',
                groupCreated: 'Grupo creado correctamente',
                groupCreateError: 'No se pudo crear el grupo',
                friendRemoved: '{name} fue eliminado de tus amigos',
                removeFriendError: 'No se pudo eliminar a este amigo',
                memberAdded: '{name} se unió al grupo',
                inviteLinkSent: 'Enlace de invitación enviado a {name} por mensaje',
                addMemberError: 'No se pudo añadir al miembro',
                leftGroup: 'Saliste de {name}',
                leaveGroupError: 'No se pudo salir del grupo',
                groupDeleted: '{name} fue eliminado',
                deleteGroupError: 'No se pudo eliminar el grupo'
            },
            groupInvite: {
                cardTitle: 'Invitación a un grupo',
                openLink: 'Abrir invitación',
                pageTitle: 'Invitación a un grupo',
                loading: 'Cargando invitación...',
                invitedBy: 'Invitado por {username}',
                memberCount: '{count} miembro | {count} miembros',
                accept: 'Aceptar',
                decline: 'Rechazar',
                accepting: 'Uniéndose...',
                declining: 'Rechazando...',
                acceptedTitle: 'Invitación aceptada',
                acceptedDesc: 'Ahora eres miembro de {name}.',
                declinedTitle: 'Invitación rechazada',
                declinedDesc: 'Has rechazado la invitación para unirte a {name}.',
                expiredTitle: 'Invitación expirada',
                expiredDesc: 'Este enlace de invitación ya no es válido.',
                deletedTitle: 'Grupo no disponible',
                deletedDesc: 'Este grupo fue eliminado o ya no está disponible.',
                inviterNote: 'Esperando la respuesta del destinatario.',
                openGroup: 'Abrir grupo',
                backToSocial: 'Volver a Social',
                loadError: 'No se pudo cargar esta invitación de grupo.',
                actionError: 'No se pudo procesar esta invitación.',
                sentBadge: 'Invitación enviada'
            }
        }
    }
}

const i18n = createI18n({
    legacy: false, // you must set `false`, to use Composition API
    locale: 'English', // set locale
    fallbackLocale: 'English', // set fallback locale
    messages, // set locale messages
})

export default i18n
