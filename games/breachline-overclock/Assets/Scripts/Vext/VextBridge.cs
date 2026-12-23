using System;
using System.Collections.Generic;
using System.Net.Sockets;
using System.Text;
using System.Threading.Tasks;
using UnityEngine;
using UnityEngine.Networking;

namespace Breachline.Vext
{
    [Serializable]
    public class VextFriendInfo
    {
        public string id;
        public string username;
        public string profile_pic;
        public string status;
        public string current_game;
        public bool is_bot;
    }

    [Serializable]
    public class VextGroupInfo
    {
        public string id;
        public string name;
        public string description;
        public string owner_id;
        public string[] members;
    }

    [Serializable]
    internal class VextFriendArrayWrapper { public VextFriendInfo[] items; }

    [Serializable]
    internal class VextGroupArrayWrapper { public VextGroupInfo[] items; }
    public struct VextLaunchConfig
    {
        public string ApiBaseUrl;
        public string AuthToken;
        public string LobbyId;
        public string UserId;
        public string Username;
        public int Elo;
        public int Tokens;
        public int IpcPort;
        public bool IsSpectator;
        /// <summary>Instance bot (ami simulé) : joue toute seule, sans interface.</summary>
        public bool IsBot;
        /// <summary>Bot : héberge la partie au lieu de rejoindre.</summary>
        public bool BotHost;
        /// <summary>Level of the bots (--bot-level facile|normal|difficile|expert, or blue:red); empty = the menu's choice.</summary>
        public string BotLevel;
        /// <summary>Bot : adresse de l'hôte à rejoindre (127.0.0.1 par défaut).</summary>
        public string BotJoinAddress;
        /// <summary>Auto-test visuel : dossier des captures/rapport (--autotest &lt;dossier&gt;).</summary>
        public string AutoTestDir;
        public float AutoTestSeconds;
        /// <summary>Auto-test: also create and look up an online room on the Vext API (--autotest-online).</summary>
        public bool AutoTestOnline;
        /// <summary>Durée d'une manche en secondes (--round-seconds, 0 = valeur par défaut).</summary>
        public float RoundSeconds;
        /// <summary>Joueurs par équipe pour une partie contre des bots (--team-size 3/4/5).</summary>
        public int TeamSize;
        /// <summary>Manches avant le changement de camp (--half-rounds, auto-test) ; 0 = défaut.</summary>
        public int HalfRounds;
        /// <summary>UDP port to host on, or to join when the address names none (--port).</summary>
        public ushort Port;
        /// <summary>Dedicated server without a local player (--server, always on in a server build).</summary>
        public bool IsServer;
        /// <summary>Dedicated server: players per team, 3 to 5 (--format).</summary>
        public int ServerFormat;
        /// <summary>Dedicated server: minutes without players before it quits (--empty-minutes).</summary>
        public float ServerEmptyMinutes;
        /// <summary>Dedicated server: accept players without a Vext account (--allow-guests, local tests).</summary>
        public bool AllowGuests;
        /// <summary>Dedicated server: "ip:port" that players type; tickets issued for another address are refused.</summary>
        public string PublicAddress;
        /// <summary>Le joueur local est piloté automatiquement (bot ou auto-test).</summary>
        public bool AutoPilot => IsBot || !string.IsNullOrEmpty(AutoTestDir);
        public bool HasAuth => !string.IsNullOrEmpty(AuthToken);
    }

    [Serializable]
    internal class VextUserPayload
    {
        public string id;
        public string _id;
        public string username;
        public int elo;
        public int tokens;
    }

    [Serializable]
    internal class VextLoginResponse
    {
        public string token;
        public VextUserPayload user;
    }

    /// <summary>
    /// Steamworks-style bridge for VEXT Desktop:
    /// reads --vext-* CLI arguments and VEXT_* environment variables,
    /// fetches the live VEXT user profile, and supports in-game VEXT login.
    /// </summary>
    public class VextBridge : MonoBehaviour
    {
        public static VextLaunchConfig Config { get; private set; }
        public static List<VextFriendInfo> Friends { get; private set; } = new List<VextFriendInfo>();
        public static List<VextGroupInfo> Groups { get; private set; } = new List<VextGroupInfo>();
        public static event Action OnProfileUpdated;

        [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.BeforeSceneLoad)]
        private static void InitializeFromEnvironment()
        {
            Config = ParseLaunchContext(
                Environment.GetCommandLineArgs(),
                Environment.GetEnvironmentVariable("VEXT_API_URL"),
                Environment.GetEnvironmentVariable("VEXT_TOKEN"),
                Environment.GetEnvironmentVariable("VEXT_USER")
            );

            if (Config.HasAuth)
            {
                _ = InitializeAuthenticatedAsync();
            }
        }

        private static async Task InitializeAuthenticatedAsync()
        {
            if (string.IsNullOrEmpty(Config.Username))
            {
                await FetchProfileAsync();
            }
            await FetchSocialAsync();
        }

        public static VextLaunchConfig ParseArgs(string[] args)
        {
            return ParseLaunchContext(args, null, null, null);
        }

        public static VextLaunchConfig ParseLaunchContext(
            string[] args,
            string envApiUrl,
            string envToken,
            string envUserJson)
        {
            var cfg = new VextLaunchConfig
            {
                ApiBaseUrl = SanitizeApiUrl(envApiUrl),
                AuthToken = envToken ?? string.Empty,
                LobbyId = string.Empty,
                UserId = string.Empty,
                Username = string.Empty,
                Elo = 1000,
                Tokens = 0,
                Port = NetworkEndpoint.DefaultPort,
                ServerFormat = DefaultServerFormat,
                ServerEmptyMinutes = DefaultServerEmptyMinutes
            };
#if UNITY_SERVER && !UNITY_EDITOR
            cfg.IsServer = true;
#endif

            if (!string.IsNullOrEmpty(envUserJson))
            {
                try
                {
                    var u = JsonUtility.FromJson<VextUserPayload>(envUserJson);
                    if (u != null)
                    {
                        cfg.UserId = !string.IsNullOrEmpty(u.id) ? u.id : (u._id ?? string.Empty);
                        cfg.Username = u.username ?? string.Empty;
                        if (u.elo > 0) cfg.Elo = u.elo;
                        cfg.Tokens = u.tokens;
                    }
                }
                catch { }
            }

            if (args != null)
            {
                for (int i = 0; i < args.Length; i++)
                {
                    if (args[i] == "--vext-spectate")
                    {
                        cfg.IsSpectator = true;
                        continue;
                    }
                    if (args[i] == "--autotest-online")
                    {
                        cfg.AutoTestOnline = true;
                        continue;
                    }
                    if (args[i] == "--vext-bot")
                    {
                        cfg.IsBot = true;
                        continue;
                    }
                    if (args[i] == "--allow-guests")
                    {
                        cfg.AllowGuests = true;
                        continue;
                    }
                    if (args[i] == "--server")
                    {
                        cfg.IsServer = true;
                        continue;
                    }
                    if (args[i] == "--bot-host")
                    {
                        cfg.IsBot = true;
                        cfg.BotHost = true;
                        continue;
                    }
                    if (i >= args.Length - 1) continue;
                    switch (args[i])
                    {
                        case "--vext-api":
                            cfg.ApiBaseUrl = SanitizeApiUrl(args[++i]);
                            break;
                        case "--vext-token":
                            cfg.AuthToken = args[++i];
                            break;
                        case "--vext-lobby":
                            cfg.LobbyId = args[++i];
                            break;
                        case "--vext-user-id":
                            cfg.UserId = args[++i];
                            break;
                        case "--vext-username":
                            cfg.Username = args[++i];
                            break;
                        case "--autotest":
                            cfg.AutoTestDir = args[++i];
                            break;
                        case "--port":
                            if (NetworkEndpoint.TryParsePort(args[++i], out ushort port)) cfg.Port = port;
                            else Debug.LogWarning($"[Vext] Invalid --port '{args[i]}', using {cfg.Port}");
                            break;
                        case "--public-address":
                            cfg.PublicAddress = args[++i];
                            break;
                        case "--bot-level":
                            cfg.BotLevel = args[++i];
                            foreach (string level in cfg.BotLevel.Split(':'))
                                if (!Breachline.Player.BotLevels.TryParse(level, out _)) Debug.LogWarning($"[Bot] Unknown --bot-level '{level}', using normal");
                            break;
                        case "--format":
                            if (int.TryParse(args[++i], out int format) && format >= 3 && format <= 5) cfg.ServerFormat = format;
                            else Debug.LogWarning($"[Vext] Invalid --format '{args[i]}', using {cfg.ServerFormat}");
                            break;
                        case "--empty-minutes":
                            if (float.TryParse(args[++i], System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out float minutes) && minutes > 0f) cfg.ServerEmptyMinutes = minutes;
                            else Debug.LogWarning($"[Vext] Invalid --empty-minutes '{args[i]}', using {cfg.ServerEmptyMinutes}");
                            break;
                        case "--half-rounds":
                            if (int.TryParse(args[++i], out int hr)) cfg.HalfRounds = hr;
                            break;
                        case "--team-size":
                            if (int.TryParse(args[++i], out int ts)) cfg.TeamSize = ts;
                            break;
                        case "--round-seconds":
                            if (float.TryParse(args[++i], System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out float rs)) cfg.RoundSeconds = rs;
                            break;
                        case "--autotest-seconds":
                            if (float.TryParse(args[++i], System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out float secs)) cfg.AutoTestSeconds = secs;
                            break;
                        case "--bot-join":
                            cfg.IsBot = true;
                            cfg.BotJoinAddress = args[++i];
                            break;
                        case "--vext-ipc-port":
                            if (int.TryParse(args[++i], out int parsedPort)) cfg.IpcPort = parsedPort;
                            break;
                    }
                }
            }

            if (cfg.IpcPort <= 0 && int.TryParse(Environment.GetEnvironmentVariable("VEXT_IPC_PORT"), out int envPort))
            {
                cfg.IpcPort = envPort;
            }

            if (cfg.IsServer)
            {
                // A server never plays and never acts on behalf of a Vext account.
                cfg.IsBot = false;
                cfg.BotHost = false;
                cfg.AutoTestDir = string.Empty;
                cfg.AuthToken = string.Empty;
                cfg.UserId = string.Empty;
                cfg.IpcPort = 0;
            }

            if (cfg.IsBot)
            {
                // Le bot hérite de l'environnement du joueur qui l'a lancé : il ne doit jamais
                // utiliser son compte Vext ni envoyer de présence à sa place.
                cfg.AuthToken = string.Empty;
                cfg.IpcPort = 0;
                cfg.UserId = string.Empty;
                if (string.IsNullOrEmpty(cfg.Username) || !HasArg(args, "--vext-username")) cfg.Username = "VextBot";
                if (string.IsNullOrEmpty(cfg.BotJoinAddress)) cfg.BotJoinAddress = "127.0.0.1";
            }

            return cfg;
        }

        public const int DefaultServerFormat = 5;
        public const float DefaultServerEmptyMinutes = 5f;
        public const string DefaultApiBaseUrl = "https://hoopslive.ch/vext";
        public const string GameKey = "breachline-overclock";
        private const int MaxLobbyIdLength = 128;

        /// <summary>
        /// Returns the API base URL without a trailing slash, or the default URL when the value is
        /// not an absolute HTTPS URL. Plain HTTP is accepted on loopback only (local development),
        /// so the game token is never sent in clear text or to a scheme such as file://.
        /// </summary>
        public static string SanitizeApiUrl(string value)
        {
            if (string.IsNullOrWhiteSpace(value)) return DefaultApiBaseUrl;
            if (!Uri.TryCreate(value.Trim(), UriKind.Absolute, out var uri)) return DefaultApiBaseUrl;
            if (!string.IsNullOrEmpty(uri.UserInfo) || !string.IsNullOrEmpty(uri.Query) || !string.IsNullOrEmpty(uri.Fragment)) return DefaultApiBaseUrl;
            bool secure = uri.Scheme == Uri.UriSchemeHttps;
            bool localHttp = uri.Scheme == Uri.UriSchemeHttp && uri.IsLoopback;
            if (!secure && !localHttp) return DefaultApiBaseUrl;
            return uri.GetLeftPart(UriPartial.Path).TrimEnd('/');
        }

        /// <summary>Escapes a value for a JSON string literal (quotes, backslashes and control characters).</summary>
        public static string JsonEscape(string value)
        {
            if (string.IsNullOrEmpty(value)) return string.Empty;
            var sb = new StringBuilder(value.Length + 8);
            foreach (char c in value)
            {
                switch (c)
                {
                    case '"': sb.Append("\\\""); break;
                    case '\\': sb.Append("\\\\"); break;
                    case '\n': sb.Append("\\n"); break;
                    case '\r': sb.Append("\\r"); break;
                    case '\t': sb.Append("\\t"); break;
                    default:
                        if (c < 0x20) sb.Append("\\u").Append(((int)c).ToString("x4"));
                        else sb.Append(c);
                        break;
                }
            }
            return sb.ToString();
        }

        /// <summary>Builds the JSON body of POST /api/stats/match, from the local player's point of view.</summary>
        public static string BuildMatchResultJson(string lobbyId, bool? localTeamWon, int teamScore, int opponentScore)
        {
            string outcome = localTeamWon == null ? "draw" : (localTeamWon.Value ? "win" : "loss");
            string lobbyField = string.IsNullOrEmpty(lobbyId) || lobbyId.Length > MaxLobbyIdLength ? string.Empty : $",\"lobbyId\":\"{JsonEscape(lobbyId)}\"";
            return $"{{\"gameKey\":\"{GameKey}\"{lobbyField},\"outcome\":\"{outcome}\",\"teamScore\":{Math.Max(0, teamScore)},\"opponentScore\":{Math.Max(0, opponentScore)}}}";
        }

        /// <summary>Builds the JSON body of POST /api/auth/login; "username" holds a username or an e-mail address.</summary>
        public static string BuildLoginJson(string identifier, string password) =>
            $"{{\"username\":\"{JsonEscape((identifier ?? string.Empty).Trim())}\",\"password\":\"{JsonEscape(password)}\"}}";

        private static async Task<string> RequestGameTokenAsync(string accessToken)
        {
            using var req = new UnityWebRequest($"{Config.ApiBaseUrl}/api/auth/game-token", "POST");
            req.downloadHandler = new DownloadHandlerBuffer();
            req.SetRequestHeader("Authorization", $"Bearer {accessToken}");
            req.timeout = 15;
            var op = req.SendWebRequest();
            while (!op.isDone) await Task.Yield();
            if (req.result != UnityWebRequest.Result.Success) return null;
            try
            {
                string token = JsonUtility.FromJson<VextLoginResponse>(req.downloadHandler.text)?.token;
                return string.IsNullOrEmpty(token) ? null : token;
            }
            catch
            {
                return null;
            }
        }

        private static bool HasArg(string[] args, string name)
        {
            if (args == null) return false;
            foreach (var a in args) if (a == name) return true;
            return false;
        }

        public static async Task<bool> FetchProfileAsync()
        {
            if (!Config.HasAuth) return false;

            string url = $"{Config.ApiBaseUrl}/api/users/me";
            using var req = UnityWebRequest.Get(url);
            req.SetRequestHeader("Authorization", $"Bearer {Config.AuthToken}");

            var op = req.SendWebRequest();
            while (!op.isDone) await Task.Yield();

            if (req.result != UnityWebRequest.Result.Success) return false;

            try
            {
                var u = JsonUtility.FromJson<VextUserPayload>(req.downloadHandler.text);
                if (u != null)
                {
                    var updated = Config;
                    updated.UserId = !string.IsNullOrEmpty(u.id) ? u.id : (u._id ?? updated.UserId);
                    updated.Username = !string.IsNullOrEmpty(u.username) ? u.username : updated.Username;
                    if (u.elo > 0) updated.Elo = u.elo;
                    updated.Tokens = u.tokens;
                    Config = updated;
                    OnProfileUpdated?.Invoke();
                    return true;
                }
            }
            catch { }

            return false;
        }

        public static async Task<bool> LoginWithVextAsync(string identifier, string password)
        {
            if (string.IsNullOrWhiteSpace(identifier) || string.IsNullOrEmpty(password)) return false;

            string url = $"{Config.ApiBaseUrl}/api/auth/login";
            string json = BuildLoginJson(identifier, password);

            using var req = new UnityWebRequest(url, "POST");
            req.uploadHandler = new UploadHandlerRaw(Encoding.UTF8.GetBytes(json));
            req.downloadHandler = new DownloadHandlerBuffer();
            req.SetRequestHeader("Content-Type", "application/json");

            var op = req.SendWebRequest();
            while (!op.isDone) await Task.Yield();

            if (req.result != UnityWebRequest.Result.Success) return false;

            try
            {
                var res = JsonUtility.FromJson<VextLoginResponse>(req.downloadHandler.text);
                if (res != null && !string.IsNullOrEmpty(res.token))
                {
                    var updated = Config;
                    // Keep the limited 12 h game token rather than the 15 min account token, which also reaches the wallet.
                    updated.AuthToken = await RequestGameTokenAsync(res.token) ?? res.token;
                    if (res.user != null)
                    {
                        updated.UserId = !string.IsNullOrEmpty(res.user.id) ? res.user.id : (res.user._id ?? string.Empty);
                        updated.Username = res.user.username ?? identifier;
                        if (res.user.elo > 0) updated.Elo = res.user.elo;
                        updated.Tokens = res.user.tokens;
                    }
                    Config = updated;
                    if (string.IsNullOrEmpty(Config.Username))
                    {
                        await FetchProfileAsync();
                    }
                    await FetchSocialAsync();
                    OnProfileUpdated?.Invoke();
                    return true;
                }
            }
            catch { }

            return false;
        }

        public static List<VextFriendInfo> ParseFriendsJson(string json)
        {
            if (string.IsNullOrWhiteSpace(json)) return new List<VextFriendInfo>();
            try
            {
                string wrapped = json.TrimStart().StartsWith("[") ? $"{{\"items\":{json}}}" : json;
                var data = JsonUtility.FromJson<VextFriendArrayWrapper>(wrapped);
                return data?.items != null ? new List<VextFriendInfo>(data.items) : new List<VextFriendInfo>();
            }
            catch
            {
                return new List<VextFriendInfo>();
            }
        }

        public static List<VextGroupInfo> ParseGroupsJson(string json)
        {
            if (string.IsNullOrWhiteSpace(json)) return new List<VextGroupInfo>();
            try
            {
                string wrapped = json.TrimStart().StartsWith("[") ? $"{{\"items\":{json}}}" : json;
                var data = JsonUtility.FromJson<VextGroupArrayWrapper>(wrapped);
                return data?.items != null ? new List<VextGroupInfo>(data.items) : new List<VextGroupInfo>();
            }
            catch
            {
                return new List<VextGroupInfo>();
            }
        }

        public static async Task FetchSocialAsync()
        {
            if (!Config.HasAuth) return;

            using (var reqF = UnityWebRequest.Get($"{Config.ApiBaseUrl}/api/friends/list"))
            {
                reqF.SetRequestHeader("Authorization", $"Bearer {Config.AuthToken}");
                var opF = reqF.SendWebRequest();
                while (!opF.isDone) await Task.Yield();
                if (reqF.result == UnityWebRequest.Result.Success)
                {
                    Friends = ParseFriendsJson(reqF.downloadHandler.text);
                }
            }

            using (var reqG = UnityWebRequest.Get($"{Config.ApiBaseUrl}/api/groups/my-groups"))
            {
                reqG.SetRequestHeader("Authorization", $"Bearer {Config.AuthToken}");
                var opG = reqG.SendWebRequest();
                while (!opG.isDone) await Task.Yield();
                if (reqG.result == UnityWebRequest.Result.Success)
                {
                    Groups = ParseGroupsJson(reqG.downloadHandler.text);
                }
            }

            OnProfileUpdated?.Invoke();
        }

        public static void SendRichPresence(string state, string details, int partySize = 1, int partyMax = 4)
        {
            if (Config.IpcPort <= 0) return;

            int port = Config.IpcPort;
            string lobby = Config.LobbyId ?? string.Empty;
            string payload = $"{{\"state\":\"{JsonEscape(state)}\",\"details\":\"{JsonEscape(details)}\",\"lobbyId\":\"{JsonEscape(lobby)}\",\"partySize\":{Math.Max(0, partySize)},\"partyMax\":{Math.Max(0, partyMax)}}}\n";

            _ = Task.Run(() =>
            {
                try
                {
                    using var client = new TcpClient("127.0.0.1", port);
                    byte[] bytes = Encoding.UTF8.GetBytes(payload);
                    client.GetStream().Write(bytes, 0, bytes.Length);
                }
                catch { }
            });
        }

        /// <summary>
        /// Reports the end of a match for the local player (POST /api/stats/match).
        /// <paramref name="localTeamWon"/> is null for a draw. Each client of a player's host reports its own result;
        /// the backend ignores a second report for the same lobby.
        /// </summary>
        public static async Task<bool> ReportMatchResultAsync(bool? localTeamWon, int teamScore, int opponentScore)
        {
            if (!Config.HasAuth || Config.IsBot || Config.IsSpectator) return false;

            string url = $"{Config.ApiBaseUrl}/api/stats/match";
            string json = BuildMatchResultJson(Config.LobbyId, localTeamWon, teamScore, opponentScore);

            using var req = new UnityWebRequest(url, "POST");
            req.uploadHandler = new UploadHandlerRaw(Encoding.UTF8.GetBytes(json));
            req.downloadHandler = new DownloadHandlerBuffer();
            req.SetRequestHeader("Content-Type", "application/json");
            req.SetRequestHeader("Authorization", $"Bearer {Config.AuthToken}");
            req.timeout = 15;

            var op = req.SendWebRequest();
            while (!op.isDone) await Task.Yield();

            if (req.result != UnityWebRequest.Result.Success)
            {
                Debug.LogWarning($"[Vext] Match result not recorded: HTTP {req.responseCode}");
                return false;
            }
            return true;
        }

        public enum TicketStatus { Valid, Invalid, Unavailable }

        [Serializable]
        public class JoinTicketOwner
        {
            public string userId;
            public string username;
            public string server;
        }

        [Serializable]
        private class JoinTicketResponse
        {
            public string ticket;
        }

        /// <summary>A joining bot never uses the player's session; a developer can give it a test account here.</summary>
        private static string JoinToken => Config.IsBot && !_botSignedIn
            ? Environment.GetEnvironmentVariable("BREACHLINE_BOT_TOKEN")
            : Config.AuthToken;

        private static bool _botSignedIn;

        /// <summary>
        /// Local tests: signs a joining bot in with the test account of BREACHLINE_BOT_USER and BREACHLINE_BOT_PASSWORD,
        /// through the same code as the sign-in form. Without these variables the bot stays a guest.
        /// </summary>
        public static async Task SignInBotAsync()
        {
            string user = Environment.GetEnvironmentVariable("BREACHLINE_BOT_USER");
            string password = Environment.GetEnvironmentVariable("BREACHLINE_BOT_PASSWORD");
            if (!Config.IsBot || string.IsNullOrEmpty(user) || string.IsNullOrEmpty(password)) return;
            _botSignedIn = await LoginWithVextAsync(user, password);
            Debug.Log(_botSignedIn ? $"[Bot] Signed in to Vext as {Config.Username}" : "[Bot] Vext sign-in failed");
        }

        public static bool CanRequestJoinTicket => !string.IsNullOrEmpty(JoinToken);

        /// <summary>HTTP status of the last ticket request, 0 when Vext did not answer.</summary>
        public static long LastTicketStatus { get; private set; }

        /// <summary>Asks Vext for a one-time ticket that proves this account to a dedicated server; null on failure.</summary>
        public static async Task<string> RequestJoinTicketAsync(string server)
        {
            string token = JoinToken;
            LastTicketStatus = 0;
            if (string.IsNullOrEmpty(token)) return null;
            using var req = CreateJsonPost("/api/games/breachline/join-ticket", $"{{\"server\":\"{JsonEscape(server)}\"}}");
            req.SetRequestHeader("Authorization", $"Bearer {token}");
            var op = req.SendWebRequest();
            while (!op.isDone) await Task.Yield();
            LastTicketStatus = req.responseCode;
            if (req.result != UnityWebRequest.Result.Success)
            {
                Debug.LogWarning($"[Vext] No join ticket: HTTP {req.responseCode}");
                return null;
            }
            return JsonUtility.FromJson<JoinTicketResponse>(req.downloadHandler.text)?.ticket;
        }

        /// <summary>Dedicated servers running now, best first; null when Vext does not answer.</summary>
        public static async Task<OnlineServerInfo[]> FetchServersAsync()
        {
            using var req = UnityWebRequest.Get($"{Config.ApiBaseUrl}/api/games/breachline/servers");
            req.timeout = 5;
            var op = req.SendWebRequest();
            while (!op.isDone) await Task.Yield();
            return req.result == UnityWebRequest.Result.Success ? OnlinePlay.Parse(req.downloadHandler.text) : null;
        }

        /// <summary>Dedicated server: tells Vext that players can join it. Returns the HTTP status, 0 without an answer.</summary>
        public static async Task<long> AnnounceServerAsync(string serverKey, OnlineServerInfo server)
        {
            using var req = CreateJsonPost("/api/games/breachline/servers", JsonUtility.ToJson(server));
            req.SetRequestHeader("x-breachline-server-key", serverKey);
            var op = req.SendWebRequest();
            while (!op.isDone) await Task.Yield();
            return req.responseCode;
        }

        /// <summary>Dedicated server: exchanges a ticket for the account it was issued to. A ticket works once.</summary>
        public static async Task<(TicketStatus status, JoinTicketOwner owner)> RedeemJoinTicketAsync(string serverKey, string ticket)
        {
            using var req = CreateJsonPost("/api/games/breachline/join-ticket/redeem", $"{{\"ticket\":\"{JsonEscape(ticket)}\"}}");
            req.SetRequestHeader("x-breachline-server-key", serverKey);
            var op = req.SendWebRequest();
            while (!op.isDone) await Task.Yield();
            if (req.result == UnityWebRequest.Result.Success)
                return (TicketStatus.Valid, JsonUtility.FromJson<JoinTicketOwner>(req.downloadHandler.text));
            if (req.responseCode == 404 || req.responseCode == 422) return (TicketStatus.Invalid, null);
            Debug.LogWarning($"[Server] Vext account check unavailable: HTTP {req.responseCode} {req.error}");
            return (TicketStatus.Unavailable, null);
        }

        /// <summary>Waits before each attempt to report a match, in seconds. The backend ignores repeated reports.</summary>
        private static readonly int[] ReportDelays = { 0, 2, 10, 30 };

        /// <summary>Dedicated server: reports a finished match with the server key; see <see cref="Breachline.Game.MatchReport"/>.</summary>
        public static async Task<bool> ReportServerMatchAsync(string json)
        {
            string serverKey = Environment.GetEnvironmentVariable("BREACHLINE_SERVER_KEY");
            if (string.IsNullOrEmpty(serverKey)) return false;
            foreach (int delay in ReportDelays)
            {
                float resumeAt = Time.realtimeSinceStartup + delay;
                while (Time.realtimeSinceStartup < resumeAt) await Task.Yield();
                using var req = CreateJsonPost("/api/games/breachline/match-results", json);
                req.SetRequestHeader("x-breachline-server-key", serverKey);
                var op = req.SendWebRequest();
                while (!op.isDone) await Task.Yield();
                if (req.result == UnityWebRequest.Result.Success)
                {
                    Debug.Log("[Server] Match results recorded");
                    return true;
                }
                Debug.LogWarning($"[Server] Match results not recorded: HTTP {req.responseCode} {req.error}");
                if (req.responseCode >= 400 && req.responseCode < 500) return false; // the same report would be refused again
            }
            return false;
        }

        private static UnityWebRequest CreateJsonPost(string path, string json) =>
            new UnityWebRequest($"{Config.ApiBaseUrl}{path}", "POST")
            {
                uploadHandler = new UploadHandlerRaw(Encoding.UTF8.GetBytes(json)) { contentType = "application/json" },
                downloadHandler = new DownloadHandlerBuffer(),
                timeout = 4,
                redirectLimit = 0 // never forward a token or the server key to another host
            };

        [Serializable]
        public class BreachlineRoomInfo
        {
            public bool success;
            public string code;
            public string hostIp;
            public int port;
        }

        public static async Task<BreachlineRoomInfo> CreateOnlineRoomAsync(ushort port = NetworkEndpoint.DefaultPort)
        {
            string url = $"{Config.ApiBaseUrl}/api/games/breachline/rooms";
            string json = $"{{\"port\":{port}}}";
            using var req = new UnityWebRequest(url, "POST");
            req.uploadHandler = new UploadHandlerRaw(Encoding.UTF8.GetBytes(json));
            req.downloadHandler = new DownloadHandlerBuffer();
            req.SetRequestHeader("Content-Type", "application/json");
            var op = req.SendWebRequest();
            while (!op.isDone) await Task.Yield();
            if (req.result != UnityWebRequest.Result.Success) return null;
            return JsonUtility.FromJson<BreachlineRoomInfo>(req.downloadHandler.text);
        }

        public static async Task<BreachlineRoomInfo> ResolveOnlineRoomAsync(string code)
        {
            string clean = UnityWebRequest.EscapeURL((code ?? string.Empty).Trim().ToUpperInvariant());
            string url = $"{Config.ApiBaseUrl}/api/games/breachline/rooms/{clean}";
            using var req = UnityWebRequest.Get(url);
            var op = req.SendWebRequest();
            while (!op.isDone) await Task.Yield();
            if (req.result != UnityWebRequest.Result.Success) return null;
            return JsonUtility.FromJson<BreachlineRoomInfo>(req.downloadHandler.text);
        }
    }
}
