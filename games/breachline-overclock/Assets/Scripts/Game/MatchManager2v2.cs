using System.Collections.Generic;
using Breachline.Cards;
using Breachline.Player;
using Unity.Netcode;
using UnityEngine;

namespace Breachline.Game
{
    public enum MatchPhase
    {
        WaitingForPlayers,
        PlayingRound,
        CardDraft,
        MatchOver
    }

    /// <summary>
    /// Server-authoritative 2v2 BO5 round loop with Overclock card drafts between rounds.
    /// </summary>
    public class MatchManager2v2 : NetworkBehaviour
    {
        [Header("Match Settings")]
        [SerializeField] private int roundsToWin = 3;
        [SerializeField] private float cardDraftTimeoutSeconds = 15f;
        [SerializeField] private Transform[] team0Spawns;
        [SerializeField] private Transform[] team1Spawns;

        public readonly NetworkVariable<MatchPhase> Phase = new NetworkVariable<MatchPhase>(
            MatchPhase.WaitingForPlayers, NetworkVariableReadPermission.Everyone, NetworkVariableWritePermission.Server);

        public readonly NetworkVariable<int> Team0Score = new NetworkVariable<int>(
            0, NetworkVariableReadPermission.Everyone, NetworkVariableWritePermission.Server);

        public readonly NetworkVariable<int> Team1Score = new NetworkVariable<int>(
            0, NetworkVariableReadPermission.Everyone, NetworkVariableWritePermission.Server);

        public readonly NetworkVariable<int> CurrentRound = new NetworkVariable<int>(
            0, NetworkVariableReadPermission.Everyone, NetworkVariableWritePermission.Server);

        private readonly Dictionary<ulong, NetworkPlayerController2D> _players = new Dictionary<ulong, NetworkPlayerController2D>();
        private readonly HashSet<ulong> _draftedClients = new HashSet<ulong>();
        private int _losingTeamForDraft = -1;
        private float _draftEndTime;
        private List<string> _offeredCardIds = new List<string>();
        [SerializeField] private float roundEndPauseSeconds = 2.5f;
        private float _roundEndAt = -1f;
        private int _pendingLoser;
        private bool _pendingMatchOver;

        public static MatchManager2v2 Instance { get; private set; }
        public int ClientDraftTeam { get; private set; } = -1;
        public string[] ClientOfferedCardIds { get; private set; } = System.Array.Empty<string>();
        public event System.Action OnDraftOffered;

        public override void OnNetworkSpawn()
        {
            Instance = this;
            if (!IsServer) return;
            NetworkManager.OnClientConnectedCallback += OnClientConnected;
            NetworkManager.OnClientDisconnectCallback += OnClientDisconnected;
        }

        public override void OnNetworkDespawn()
        {
            if (!IsServer || NetworkManager == null) return;
            NetworkManager.OnClientConnectedCallback -= OnClientConnected;
            NetworkManager.OnClientDisconnectCallback -= OnClientDisconnected;
        }

        private void OnClientConnected(ulong clientId)
        {
            var playerObj = NetworkManager.SpawnManager.GetPlayerNetworkObject(clientId);
            if (playerObj == null) return;

            var controller = playerObj.GetComponent<NetworkPlayerController2D>();
            if (controller == null) return;

            // Authority assigns team 0 / team 1 balanced
            int team0Count = CountTeam(0);
            int team1Count = CountTeam(1);
            controller.TeamId.Value = team0Count <= team1Count ? 0 : 1;
            _players[clientId] = controller;

            if (Phase.Value == MatchPhase.WaitingForPlayers && _players.Count >= 2)
            {
                StartNextRoundServer();
            }
        }

        private void OnClientDisconnected(ulong clientId)
        {
            _players.Remove(clientId);
        }

        private void Update()
        {
            if (!IsServer) return;

            if (Phase.Value == MatchPhase.PlayingRound)
            {
                if (_roundEndAt > 0f)
                {
                    // Courte pause après l'élimination : bannière + effet de mort visibles avant le draft
                    if (Time.time >= _roundEndAt)
                    {
                        _roundEndAt = -1f;
                        if (_pendingMatchOver) Phase.Value = MatchPhase.MatchOver;
                        else StartCardDraftServer(_pendingLoser);
                    }
                }
                else
                {
                    CheckRoundElimination();
                }
            }
            else if (Phase.Value == MatchPhase.CardDraft && Time.time >= _draftEndTime)
            {
                StartNextRoundServer();
            }
        }

        private void CheckRoundElimination()
        {
            bool team0Alive = HasAlivePlayer(0);
            bool team1Alive = HasAlivePlayer(1);

            if (team0Alive && team1Alive) return;

            int winnerTeam = team0Alive ? 0 : 1;
            int loserTeam = winnerTeam == 0 ? 1 : 0;

            if (winnerTeam == 0) Team0Score.Value++;
            else Team1Score.Value++;
            Debug.Log($"[Match] Manche {CurrentRound.Value} gagnée par l'équipe {(winnerTeam == 0 ? "BLEUE" : "ROUGE")} ({Team0Score.Value}-{Team1Score.Value})");

            _pendingMatchOver = Team0Score.Value >= roundsToWin || Team1Score.Value >= roundsToWin;
            _pendingLoser = loserTeam;
            _roundEndAt = Time.time + roundEndPauseSeconds;
        }

        private void StartCardDraftServer(int losingTeam)
        {
            _losingTeamForDraft = losingTeam;
            _draftedClients.Clear();
            _draftEndTime = Time.time + cardDraftTimeoutSeconds;

            var options = OverclockCardCatalog.PickRandomOptions(3);
            _offeredCardIds = options.ConvertAll(c => c.Id);

            Phase.Value = MatchPhase.CardDraft;
            OfferCardsClientRpc(losingTeam, string.Join(",", _offeredCardIds));
        }

        [ClientRpc]
        private void OfferCardsClientRpc(int losingTeam, string commaSeparatedCardIds)
        {
            ClientDraftTeam = losingTeam;
            ClientOfferedCardIds = string.IsNullOrEmpty(commaSeparatedCardIds)
                ? System.Array.Empty<string>()
                : commaSeparatedCardIds.Split(',');
            OnDraftOffered?.Invoke();
        }

        [ServerRpc(RequireOwnership = false)]
        public void SubmitCardPickServerRpc(string cardId, ServerRpcParams rpcParams = default)
        {
            if (Phase.Value != MatchPhase.CardDraft) return;

            ulong senderId = rpcParams.Receive.SenderClientId;
            if (!_players.TryGetValue(senderId, out var player)) return;
            if (player.TeamId.Value != _losingTeamForDraft) return;
            if (_draftedClients.Contains(senderId)) return;
            if (!_offeredCardIds.Contains(cardId)) return;

            var card = OverclockCardCatalog.GetById(cardId);
            if (card == null) return;

            _draftedClients.Add(senderId);
            var updated = OverclockCardCatalog.ApplyCard(player.Modifiers, card);
            player.ApplyModifiersServer(updated);

            if (_draftedClients.Count >= CountTeam(_losingTeamForDraft))
            {
                StartNextRoundServer();
            }
        }

        private void StartNextRoundServer()
        {
            _roundEndAt = -1f;
            CurrentRound.Value++;
            Phase.Value = MatchPhase.PlayingRound;
            Debug.Log($"[Match] Début de la manche {CurrentRound.Value} ({_players.Count} joueurs)");

            int idx0 = 0;
            int idx1 = 0;
            foreach (var kvp in _players)
            {
                var p = kvp.Value;
                Vector2 spawn = Vector2.zero;
                if (p.TeamId.Value == 0 && team0Spawns != null && team0Spawns.Length > 0)
                {
                    spawn = team0Spawns[idx0++ % team0Spawns.Length].position;
                }
                else if (p.TeamId.Value == 1 && team1Spawns != null && team1Spawns.Length > 0)
                {
                    spawn = team1Spawns[idx1++ % team1Spawns.Length].position;
                }
                else
                {
                    spawn = p.TeamId.Value == 0 ? new Vector2(-8f, idx0++ * 2f) : new Vector2(8f, idx1++ * 2f);
                }

                p.ResetForRoundServer(spawn);
            }
        }

        private int CountTeam(int teamId)
        {
            int count = 0;
            foreach (var p in _players.Values)
            {
                if (p.TeamId.Value == teamId) count++;
            }
            return count;
        }

        private bool HasAlivePlayer(int teamId)
        {
            foreach (var p in _players.Values)
            {
                if (p.TeamId.Value == teamId && p.IsAlive.Value) return true;
            }
            return false;
        }
    }
}
