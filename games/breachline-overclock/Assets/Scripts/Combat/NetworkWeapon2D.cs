using System.Collections;
using Breachline.Player;
using Unity.Netcode;
using UnityEngine;
using UnityEngine.InputSystem;

namespace Breachline.Combat
{
    /// <summary>
    /// Équipement du joueur : or, arme principale et arme secondaire achetées (pistolet rouillé gratuit par défaut),
    /// utilitaires (fumigène, flash, capteur), arme en main.
    /// L'achat se fait pendant la phase d'achat (début de manche, joueurs immobiles).
    /// L'équipement est conservé si l'on survit à la manche, perdu si l'on meurt.
    /// </summary>
    [RequireComponent(typeof(NetworkPlayerController2D))]
    public class NetworkWeapon2D : NetworkBehaviour
    {
        [Header("Weapon Settings")]
        [SerializeField] private NetworkProjectile2D projectilePrefab;
        [SerializeField] private Transform muzzlePoint;

        /// <summary>Arme en main (index du catalogue).</summary>
        public readonly NetworkVariable<int> WeaponIndex = new NetworkVariable<int>(
            -1, NetworkVariableReadPermission.Everyone, NetworkVariableWritePermission.Server);

        /// <summary>Arme principale achetée (-1 = aucune).</summary>
        public readonly NetworkVariable<int> PrimaryIndex = new NetworkVariable<int>(
            -1, NetworkVariableReadPermission.Everyone, NetworkVariableWritePermission.Server);

        /// <summary>Arme secondaire achetée (pistolet ; -1 = pistolet rouillé gratuit).</summary>
        public readonly NetworkVariable<int> SecondaryIndex = new NetworkVariable<int>(
            -1, NetworkVariableReadPermission.Everyone, NetworkVariableWritePermission.Server);

        /// <summary>Or disponible.</summary>
        public readonly NetworkVariable<int> Credits = new NetworkVariable<int>(
            0, NetworkVariableReadPermission.Everyone, NetworkVariableWritePermission.Server);

        /// <summary>Utilitaires possédés (bit 0 = fumigène, 1 = flash, 2 = capteur).</summary>
        public readonly NetworkVariable<int> UtilityMask = new NetworkVariable<int>(
            0, NetworkVariableReadPermission.Everyone, NetworkVariableWritePermission.Server);

        /// <summary>Coups restants dans le chargeur de l'arme en main (-1 = inconnu).</summary>
        public readonly NetworkVariable<int> Ammo = new NetworkVariable<int>(
            -1, NetworkVariableReadPermission.Everyone, NetworkVariableWritePermission.Server);
        /// <summary>Fin du rechargement (temps serveur ; 0 = pas de rechargement).</summary>
        public readonly NetworkVariable<double> ReloadEnd = new NetworkVariable<double>(
            0, NetworkVariableReadPermission.Everyone, NetworkVariableWritePermission.Server);

        private readonly System.Collections.Generic.Dictionary<int, int> _magByWeapon = new System.Collections.Generic.Dictionary<int, int>();
        private int _ammoFor = int.MinValue;
        private double _reloadStart;

        private double ServerNow => NetworkManager != null ? NetworkManager.ServerTime.Time : Time.timeAsDouble;
        public bool IsReloading => ReloadEnd.Value > 0 && ReloadEnd.Value > ServerNow;
        /// <summary>Progression du rechargement (0..1).</summary>
        public float Reload01 => IsReloading ? Mathf.Clamp01((float)(1.0 - (ReloadEnd.Value - ServerNow) / Mathf.Max(0.1f, CurrentWeapon.ReloadSeconds))) : 0f;
        /// <summary>Compteurs (auto-test).</summary>
        public static int Reloads, DryFires;

        public void RequestReload()
        {
            if (IsServer) StartReloadServer();
            else ReloadServerRpc();
        }

        [ServerRpc]
        private void ReloadServerRpc() => StartReloadServer();

        private void StartReloadServer()
        {
            if (!IsServer || !_player.IsAlive.Value || IsReloading) return;
            var w = CurrentWeapon;
            if (Ammo.Value >= w.MagSize) return;
            _reloadStart = ServerNow;
            ReloadEnd.Value = ServerNow + w.ReloadSeconds;
            Reloads++;
            ReloadClientRpc(transform.position);
        }

        [ClientRpc]
        private void ReloadClientRpc(Vector2 pos)
        {
            // Le rechargement s'entend : une information pour l'adversaire
            NoiseSystem.Emit(pos, _player.TeamId.Value, NoiseKind.Footstep);
            Breachline.Audio.Sfx.PlayAt(Breachline.Audio.SfxId.CardPick, pos, 0.5f);
        }

        /// <summary>Nouvelle manche : chargeurs pleins.</summary>
        public void RefillServer()
        {
            if (!IsServer) return;
            _magByWeapon.Clear();
            _ammoFor = int.MinValue;
            ReloadEnd.Value = 0;
        }

        private void ServerAmmoTick()
        {
            int idx = WeaponIndex.Value;
            if (idx != _ammoFor)
            {
                // Changement d'arme : on range le chargeur de l'ancienne, on sort celui de la nouvelle ; rechargement annulé
                if (_ammoFor != int.MinValue && Ammo.Value >= 0) _magByWeapon[_ammoFor] = Ammo.Value;
                _ammoFor = idx;
                Ammo.Value = _magByWeapon.TryGetValue(idx, out int m) ? m : CurrentWeapon.MagSize;
                if (ReloadEnd.Value != 0) ReloadEnd.Value = 0;
            }
            if (ReloadEnd.Value > 0 && ServerNow >= ReloadEnd.Value)
            {
                ReloadEnd.Value = 0;
                Ammo.Value = CurrentWeapon.MagSize;
            }
            if (!_player.IsAlive.Value) return;
            // Chargeur vide : rechargement automatique
            if (Ammo.Value == 0 && ReloadEnd.Value == 0) StartReloadServer();
            // Bots : rechargent quand ils ne tirent pas et que le chargeur est entamé
            if (_player.UsesBotBrain && !_player.BotWantsFire && ReloadEnd.Value == 0 && Ammo.Value >= 0 && Ammo.Value < CurrentWeapon.MagSize * 0.45f) StartReloadServer();
        }

        private NetworkPlayerController2D _player;
        private float _nextFireTime;
        private float _nextServerFireTime;
        private float _nextFireLog;
        /// <summary>Shots refused by the server (fire-rate or muzzle position checks), for the auto-test report.</summary>
        public static int RejectedShots;
        /// <summary>Accepted fire interval as a share of the real one: absorbs network jitter between two shots.</summary>
        private const float ServerFireIntervalTolerance = 0.75f;
        /// <summary>Furthest a client-reported muzzle may be from the shooter's server position.</summary>
        private const float MaxMuzzleOffset = 1.5f;
        private float _nextThrowTime;
        private static ProjectilePool _sharedPool;
        // Achats de la phase en cours : revendus au prix fort ; le reste est revendu à moitié prix
        private readonly System.Collections.Generic.HashSet<int> _boughtThisPhase = new System.Collections.Generic.HashSet<int>();
        /// <summary>Reventes (auto-test).</summary>
        public static int Sold;

        public const int MaxCredits = 9000;

        /// <summary>Équipement (bits GearCatalog) : armure + accessoires de l'arme porteuse.</summary>
        public readonly NetworkVariable<int> GearMask = new NetworkVariable<int>(
            0, NetworkVariableReadPermission.Everyone, NetworkVariableWritePermission.Server);
        public bool HasArmor => GearCatalog.Has(GearMask.Value, Gear.Armor);
        /// <summary>Arme qui porte les accessoires : la principale, sinon le pistolet.</summary>
        public int GearCarrier => PrimaryIndex.Value >= 0 ? PrimaryIndex.Value : SecondaryOrSidearm;
        public WeaponStats CarrierBase => WeaponCatalog.GetByIndex(GearCarrier);

        public WeaponStats CurrentWeapon
        {
            get
            {
                int idx = WeaponIndex.Value >= 0 ? WeaponIndex.Value : WeaponCatalog.SidearmIndex;
                var w = WeaponCatalog.GetByIndex(idx);
                return idx == GearCarrier ? GearCatalog.Apply(w, GearMask.Value) : w;
            }
        }

        private float _bloom, _lastShotTime;
        /// <summary>Compteurs (auto-test) : tirs à la tête.</summary>
        public static int CritShots;
        public bool HoldingPrimary => PrimaryIndex.Value >= 0 && WeaponIndex.Value == PrimaryIndex.Value;
        /// <summary>Arme de l'emplacement 2 (secondaire achetée ou pistolet rouillé).</summary>
        public int SecondaryOrSidearm => SecondaryIndex.Value >= 0 ? SecondaryIndex.Value : WeaponCatalog.SidearmIndex;
        public bool HasUtility(UtilityKind k) => (UtilityMask.Value & (1 << (int)k)) != 0;

        public static bool IsSecondaryWeapon(int index) =>
            WeaponCatalog.InShop(index) && WeaponCatalog.GetByIndex(index).Category == WeaponCategory.Pistolet;

        private void Awake()
        {
            _player = GetComponent<NetworkPlayerController2D>();
        }

        public override void OnNetworkSpawn()
        {
            if (projectilePrefab != null && _sharedPool == null)
            {
                var poolGo = new GameObject("ProjectilePool");
                _sharedPool = poolGo.AddComponent<ProjectilePool>();
                _sharedPool.Initialize(projectilePrefab.gameObject);
            }
            if (IsServer && WeaponIndex.Value < 0) WeaponIndex.Value = WeaponCatalog.SidearmIndex;
        }

        // ---------- Économie / achat (serveur) ----------

        public void ResetEconomyServer(int startCredits)
        {
            if (!IsServer) return;
            Credits.Value = startCredits;
            GearMask.Value = 0;
            PrimaryIndex.Value = -1;
            SecondaryIndex.Value = -1;
            UtilityMask.Value = 0;
            WeaponIndex.Value = WeaponCatalog.SidearmIndex;
            BeginBuyPhaseServer();
        }

        public Breachline.Game.PlayerLoadout SaveLoadout() => new Breachline.Game.PlayerLoadout
        {
            Credits = Credits.Value,
            Primary = PrimaryIndex.Value,
            Secondary = SecondaryIndex.Value,
            Utilities = UtilityMask.Value,
            Gear = GearMask.Value
        };

        /// <summary>Gives a player joining a match what it owned before leaving.</summary>
        public void RestoreLoadoutServer(Breachline.Game.PlayerLoadout loadout)
        {
            if (!IsServer) return;
            ResetEconomyServer(loadout.Credits);
            PrimaryIndex.Value = loadout.Primary;
            SecondaryIndex.Value = loadout.Secondary;
            UtilityMask.Value = loadout.Utilities;
            GearMask.Value = loadout.Gear;
            WeaponIndex.Value = loadout.Primary >= 0 ? loadout.Primary : loadout.Secondary >= 0 ? loadout.Secondary : WeaponCatalog.SidearmIndex;
        }

        public void AddCreditsServer(int amount)
        {
            if (!IsServer) return;
            Credits.Value = Mathf.Clamp(Credits.Value + amount, 0, MaxCredits);
        }

        /// <summary>Début de phase d'achat : les achats précédents ne sont plus remboursables.</summary>
        public void BeginBuyPhaseServer()
        {
            _boughtThisPhase.Clear();
        }

        /// <summary>Mort : on perd tout l'équipement acheté.</summary>
        public void OnDeathServer()
        {
            if (!IsServer) return;
            PrimaryIndex.Value = -1;
            SecondaryIndex.Value = -1;
            UtilityMask.Value = 0;
            WeaponIndex.Value = WeaponCatalog.SidearmIndex;
            GearMask.Value = 0;
            _magByWeapon.Clear();
            ReloadEnd.Value = 0;
        }

        /// <summary>Prix d'un article de boutique (arme ou utilitaire).</summary>
        public static int ShopPrice(int shopIndex) =>
            GearCatalog.IsGear(shopIndex) ? GearCatalog.Prices[shopIndex - GearCatalog.ShopBase] :
            UtilityCatalog.IsUtility(shopIndex) ? UtilityCatalog.Prices[shopIndex - UtilityCatalog.ShopBase] : WeaponCatalog.GetByIndex(shopIndex).Price;

        /// <summary>L'accessoire peut-il être monté sur l'arme porteuse actuelle ?</summary>
        public bool GearFits(int shopIndex) => !GearCatalog.IsGear(shopIndex) || GearCatalog.Fits(GearCatalog.KindOf(shopIndex), CarrierBase);

        /// <summary>Article déjà possédé.</summary>
        public bool Owns(int shopIndex) =>
            GearCatalog.IsGear(shopIndex) ? GearCatalog.Has(GearMask.Value, GearCatalog.KindOf(shopIndex)) :
            UtilityCatalog.IsUtility(shopIndex) ? HasUtility(UtilityCatalog.KindOf(shopIndex))
                                                : shopIndex == PrimaryIndex.Value || shopIndex == SecondaryIndex.Value;

        /// <summary>Achat (interface, bots) : arme (index du catalogue) ou utilitaire (UtilityCatalog.ShopBase + type).</summary>
        public void RequestBuy(int shopIndex)
        {
            if (IsServer) BuyServer(shopIndex);
            else BuyServerRpc(shopIndex);
        }

        [ServerRpc]
        private void BuyServerRpc(int shopIndex) => BuyServer(shopIndex);

        public bool BuyServer(int shopIndex)
        {
            var mgr = Breachline.Game.MatchManager2v2.Instance;
            if (mgr == null || !mgr.BuyPhaseActive || !_player.IsAlive.Value) return false;
            if (Owns(shopIndex)) return false;

            if (GearCatalog.IsGear(shopIndex))
            {
                var g = GearCatalog.KindOf(shopIndex);
                int gPrice = ShopPrice(shopIndex);
                if (Credits.Value < gPrice || !GearCatalog.Fits(g, CarrierBase)) return false;
                // Remplacer un accessoire du même emplacement le revend
                for (int i = 1; i < GearCatalog.Count; i++)
                    if (i != (int)g && GearCatalog.Slots[i] == GearCatalog.Slots[(int)g] && GearCatalog.Has(GearMask.Value, (Gear)i))
                    { Credits.Value = Mathf.Min(MaxCredits, Credits.Value + RefundFor(GearCatalog.ShopBase + i)); _boughtThisPhase.Remove(GearCatalog.ShopBase + i); }
                Credits.Value -= gPrice;
                GearMask.Value = GearCatalog.ClearSlot(GearMask.Value, g) | GearCatalog.Bit(g);
                _boughtThisPhase.Add(shopIndex);
                GearCatalog.Bought++;
                _magByWeapon.Remove(GearCarrier);
                Debug.Log($"[Achat] {_player.PlayerName.Value} achète {GearCatalog.Names[(int)g]} ({gPrice} or, reste {Credits.Value})");
                return true;
            }

            if (UtilityCatalog.IsUtility(shopIndex))
            {
                int uPrice = ShopPrice(shopIndex);
                if (Credits.Value < uPrice) return false;
                Credits.Value -= uPrice;
                UtilityMask.Value |= 1 << (int)UtilityCatalog.KindOf(shopIndex);
                _boughtThisPhase.Add(shopIndex);
                Debug.Log($"[Achat] {_player.PlayerName.Value} achète {UtilityCatalog.Names[shopIndex - UtilityCatalog.ShopBase]} ({uPrice} or, reste {Credits.Value})");
                return true;
            }

            if (!WeaponCatalog.InShop(shopIndex)) return false;
            bool secondary = IsSecondaryWeapon(shopIndex);
            var slot = secondary ? SecondaryIndex : PrimaryIndex;
            // L'arme remplacée est revendue (prix fort si achetée pendant cette phase, sinon moitié prix)
            int old = slot.Value;
            int refund = old >= 0 ? RefundFor(old) : 0;
            int price = WeaponCatalog.GetByIndex(shopIndex).Price;
            if (Credits.Value + refund < price) return false;
            Credits.Value = Mathf.Clamp(Credits.Value + refund - price, 0, MaxCredits);
            if (old >= 0) _boughtThisPhase.Remove(old);
            _magByWeapon.Remove(shopIndex);
            slot.Value = shopIndex;
            _boughtThisPhase.Add(shopIndex);
            // On prend en main l'arme achetée (la secondaire seulement si on n'a pas de principale)
            if (!secondary || PrimaryIndex.Value < 0) WeaponIndex.Value = shopIndex;
            DropUnfittingGear();
            Debug.Log($"[Achat] {_player.PlayerName.Value} achète {WeaponCatalog.GetByIndex(shopIndex).Name} ({(secondary ? "secondaire" : "principale")}, {price} or, reste {Credits.Value})");
            return true;
        }

        private int RefundFor(int shopIndex)
        {
            int price = ShopPrice(shopIndex);
            return _boughtThisPhase.Contains(shopIndex) ? price : price / 2;
        }

        /// <summary>Accessoires qui ne vont pas sur la nouvelle arme porteuse : revendus automatiquement.</summary>
        private void DropUnfittingGear()
        {
            var carrier = CarrierBase;
            for (int i = 1; i < GearCatalog.Count; i++)
            {
                var g = (Gear)i;
                if (!GearCatalog.Has(GearMask.Value, g) || GearCatalog.Fits(g, carrier)) continue;
                int si = GearCatalog.ShopBase + i;
                Credits.Value = Mathf.Min(MaxCredits, Credits.Value + RefundFor(si));
                _boughtThisPhase.Remove(si);
                GearMask.Value &= ~GearCatalog.Bit(g);
                Sold++;
            }
        }

        /// <summary>Revendre un article possédé (pendant la phase d'achat).</summary>
        public void RequestSell(int shopIndex)
        {
            if (IsServer) SellServer(shopIndex);
            else SellServerRpc(shopIndex);
        }

        [ServerRpc]
        private void SellServerRpc(int shopIndex) => SellServer(shopIndex);

        public bool SellServer(int shopIndex)
        {
            var mgr = Breachline.Game.MatchManager2v2.Instance;
            if (mgr == null || !mgr.BuyPhaseActive || !_player.IsAlive.Value || !Owns(shopIndex)) return false;
            int refund = RefundFor(shopIndex);
            if (GearCatalog.IsGear(shopIndex)) GearMask.Value &= ~GearCatalog.Bit(GearCatalog.KindOf(shopIndex));
            else if (UtilityCatalog.IsUtility(shopIndex)) UtilityMask.Value &= ~(1 << (int)UtilityCatalog.KindOf(shopIndex));
            else if (shopIndex == PrimaryIndex.Value)
            {
                PrimaryIndex.Value = -1;
                if (WeaponIndex.Value == shopIndex) WeaponIndex.Value = SecondaryOrSidearm;
            }
            else if (shopIndex == SecondaryIndex.Value)
            {
                SecondaryIndex.Value = -1;
                if (WeaponIndex.Value == shopIndex) WeaponIndex.Value = PrimaryIndex.Value >= 0 ? PrimaryIndex.Value : WeaponCatalog.SidearmIndex;
            }
            else return false;
            _boughtThisPhase.Remove(shopIndex);
            Credits.Value = Mathf.Min(MaxCredits, Credits.Value + refund);
            Sold++;
            DropUnfittingGear();
            Debug.Log($"[Achat] {_player.PlayerName.Value} revend l'article {shopIndex} (+{refund} or, total {Credits.Value})");
            return true;
        }

        /// <summary>Changer d'arme : 0 = principale, 1 = secondaire.</summary>
        public void RequestSwitch(int slot)
        {
            if (IsServer) SwitchServer(slot);
            else
            {
                // The server refuses shots during the draw time: wait for it locally too.
                if (SwitchTarget(slot) != WeaponIndex.Value) _nextFireTime = Mathf.Max(_nextFireTime, Time.time + DrawSeconds);
                SwitchServerRpc(slot);
            }
        }

        /// <summary>Time needed to draw a weapon before it can fire.</summary>
        private const float DrawSeconds = 0.45f;

        private int SwitchTarget(int slot) => slot == 0 && PrimaryIndex.Value >= 0 ? PrimaryIndex.Value : SecondaryOrSidearm;

        [ServerRpc]
        private void SwitchServerRpc(int slot) => SwitchServer(slot);

        private void SwitchServer(int slot)
        {
            int target = SwitchTarget(slot);
            if (WeaponIndex.Value != target)
            {
                WeaponIndex.Value = target;
                _nextFireTime = Time.time + DrawSeconds; // temps de sortie de l'arme
                _nextServerFireTime = Mathf.Max(_nextServerFireTime, Time.time + DrawSeconds * ServerFireIntervalTolerance);
            }
        }

        // ---------- Utilitaires ----------

        /// <summary>Lancer un utilitaire vers un point (joueur : Q / E / F vers la souris ; bots).</summary>
        public void RequestThrow(UtilityKind kind, Vector2 target)
        {
            if (!HasUtility(kind)) return;
            if (IsServer) ThrowServer(kind, target);
            else ThrowServerRpc((int)kind, target);
        }

        [ServerRpc]
        private void ThrowServerRpc(int kind, Vector2 target) => ThrowServer((UtilityKind)kind, target);

        private void ThrowServer(UtilityKind kind, Vector2 target)
        {
            if (!_player.IsAlive.Value || NetworkPlayerController2D.Frozen || _player.MovementRefused || !HasUtility(kind) || Time.time < _nextThrowTime) return;
            _nextThrowTime = Time.time + 0.8f;
            UtilityMask.Value &= ~(1 << (int)kind);

            Vector2 from = transform.position;
            Vector2 dir = target - from;
            float dist = Mathf.Clamp(dir.magnitude, 1f, UtilityCatalog.Range[(int)kind]);
            dir = dir.sqrMagnitude > 0.0001f ? dir.normalized : (Vector2)transform.up;
            var hit = Physics2D.CircleCast(from, 0.15f, dir, dist, _player.ObstacleMaskValue);
            if (hit.collider != null) dist = Mathf.Max(0.3f, hit.distance - 0.2f);
            Vector2 to = from + dir * dist;

            UtilityCatalog.Thrown++;
            Debug.Log($"[Utilitaire] {_player.PlayerName.Value} lance {UtilityCatalog.Names[(int)kind]} vers {to}");
            ThrowClientRpc((int)kind, from, to, _player.TeamId.Value);
            if (kind == UtilityKind.Flash) StartCoroutine(FlashServer(to));
            else if (kind == UtilityKind.Sensor) StartCoroutine(SensorServer(to, _player.TeamId.Value));
        }

        [ClientRpc]
        private void ThrowClientRpc(int kind, Vector2 from, Vector2 to, int team)
        {
            UtilityFx.Throw((UtilityKind)kind, from, to, team);
        }

        /// <summary>Flash : aveugle ceux qui la voient, selon l'angle du regard et la distance (alliés compris).</summary>
        private IEnumerator FlashServer(Vector2 at)
        {
            int round = CurrentRound;
            yield return new WaitForSeconds(UtilityCatalog.FlightSeconds);
            if (round != CurrentRound) yield break;
            UtilityCatalog.FlashesPopped++;
            foreach (var p in NetworkPlayerController2D.AllPlayers)
            {
                if (p == null || !p.IsAlive.Value) continue;
                Vector2 pos = p.transform.position;
                Vector2 to = at - pos;
                float d = to.magnitude;
                if (d > UtilityCatalog.FlashRadius) continue;
                if (d > 0.05f && Physics2D.Raycast(pos, to / d, d, p.ObstacleMaskValue).collider != null) continue;
                if (SmokeField.Blocks(pos, at)) continue;
                float ang = d > 0.05f ? Vector2.Angle(p.transform.up, to) : 0f;
                float secs = ang < 60f ? UtilityCatalog.FlashMaxBlind : ang < 110f ? 1.1f : d < 2.5f ? 0.5f : 0f;
                secs *= Mathf.Lerp(1f, 0.6f, d / UtilityCatalog.FlashRadius);
                if (secs < 0.05f) continue;
                p.BlindServer(secs);
                UtilityCatalog.PlayersBlinded++;
            }
        }

        /// <summary>Capteur : révèle à l'équipe les ennemis dans le rayon (à travers les murs) pendant 10 s.</summary>
        private IEnumerator SensorServer(Vector2 at, int team)
        {
            int round = CurrentRound;
            yield return new WaitForSeconds(UtilityCatalog.FlightSeconds);
            UtilityCatalog.SensorsPlaced++;
            float end = Time.time + UtilityCatalog.SensorSeconds;
            while (Time.time < end && round == CurrentRound)
            {
                var mgr = Breachline.Game.MatchManager2v2.Instance;
                if (mgr != null && mgr.RoundEnding.Value) yield break;
                foreach (var p in NetworkPlayerController2D.AllPlayers)
                {
                    if (p == null || !p.IsAlive.Value || p.TeamId.Value == team) continue;
                    if (((Vector2)p.transform.position - at).sqrMagnitude > UtilityCatalog.SensorRadius * UtilityCatalog.SensorRadius) continue;
                    if (!p.IsSpotted) UtilityCatalog.SensorReveals++;
                    p.SpotServer(0.7f);
                }
                yield return new WaitForSeconds(0.5f);
            }
        }

        private static int CurrentRound
        {
            get
            {
                var mgr = Breachline.Game.MatchManager2v2.Instance;
                return mgr != null ? mgr.CurrentRound.Value : 0;
            }
        }

        // ---------- Tir ----------

        private Camera _mainCam;
        private Camera MainCam => _mainCam != null ? _mainCam : (_mainCam = Camera.main);

        private void Update()
        {
            if (IsServer && IsSpawned) ServerAmmoTick();
            if (!IsOwner || !_player.IsAlive.Value) return;
            bool brain = _player.UsesBotBrain;

            // Changement d'arme (joueur humain) : 1 / 2 ou molette ; utilitaires Q / E / F vers la souris
            if (!brain && _player.IsLocalHuman)
            {
                var kb = Keyboard.current;
                var mouseW = Mouse.current;
                bool menu = Breachline.UI.SettingsMenu.IsOpen;
                if (!menu && Breachline.UI.Binds.Down(Breachline.UI.BindAction.Reload) && !NetworkPlayerController2D.Frozen) RequestReload();
                if (menu) { }
                else if (Breachline.UI.Binds.Down(Breachline.UI.BindAction.Primary)) RequestSwitch(0);
                else if (Breachline.UI.Binds.Down(Breachline.UI.BindAction.Secondary)) RequestSwitch(1);
                else if (mouseW != null && Mathf.Abs(mouseW.scroll.ReadValue().y) > 0.1f && PrimaryIndex.Value >= 0)
                    RequestSwitch(HoldingPrimary ? 1 : 0);

                var cam = MainCam;
                if (!menu && mouseW != null && !NetworkPlayerController2D.Frozen && cam != null)
                {
                    int k = Breachline.UI.Binds.Down(Breachline.UI.BindAction.Smoke) ? 0 : Breachline.UI.Binds.Down(Breachline.UI.BindAction.Flash) ? 1 : Breachline.UI.Binds.Down(Breachline.UI.BindAction.Sensor) ? 2 : -1;
                    if (k >= 0)
                    {
                        Vector2 world = cam.ScreenToWorldPoint(mouseW.position.ReadValue());
                        RequestThrow((UtilityKind)k, world);
                    }
                }
            }

            if (NetworkPlayerController2D.Frozen) return;
            var mouse = Mouse.current;
            bool wantFire = brain ? _player.BotWantsFire : mouse != null && mouse.leftButton.isPressed;
            if (!wantFire) return;
            // Pas de tir à travers l'interface d'achat
            if (!brain && (Breachline.UI.BreachlineHudAndDraftUI.PointerOverUi || Breachline.UI.SettingsMenu.IsOpen || Breachline.UI.BreachlineHudAndDraftUI.ShopVisible)) return;

            var weapon = CurrentWeapon;
            float interval = 1f / Mathf.Max(0.5f, weapon.FireRate * _player.Modifiers.FireRateMultiplier);
            if (Time.time < _nextFireTime) return;
            // Chargeur vide ou rechargement en cours : pas de tir
            if (IsReloading || Ammo.Value == 0)
            {
                if (!brain && mouse != null && mouse.leftButton.wasPressedThisFrame && !IsReloading) RequestReload();
                return;
            }

            _nextFireTime = Time.time + interval;
            Vector2 origin = muzzlePoint != null ? (Vector2)muzzlePoint.position : (Vector2)transform.position + (Vector2)transform.up * 0.65f;
            if (IsServer) FireServer(origin, transform.up, _player.MovementFactor);
            else FireServerRpc(origin, transform.up, _player.MovementFactor);
        }

        [ServerRpc]
        private void FireServerRpc(Vector2 origin, Vector2 direction, float movementFactor) => FireServer(origin, direction, movementFactor);

        private void FireServer(Vector2 origin, Vector2 direction, float movementFactor)
        {
            if (!_player.IsAlive.Value || projectilePrefab == null)
            {
                if (projectilePrefab == null) Debug.LogWarning("[Weapon] Aucun prefab de projectile");
                return;
            }
            if (Breachline.Vext.VextBridge.Config.IsBot && Time.time >= _nextFireLog)
            {
                _nextFireLog = Time.time + 5f;
                Debug.Log($"[Weapon] {_player.PlayerName.Value} tire depuis {origin} vers {direction}");
            }
            // Buy phase and round end: a modified client could shoot while everyone else is locked.
            // Not counted as refused, since an honest shot may still be in flight when the round ends.
            if (NetworkPlayerController2D.Frozen || _player.MovementRefused) return;
            // Negated so that NaN is refused as well
            if (!(direction.sqrMagnitude >= 0.001f) || float.IsInfinity(direction.sqrMagnitude)) return;
            movementFactor = SanitizeMovementFactor(movementFactor);
            if (IsReloading || Ammo.Value == 0) { DryFires++; return; }

            var weapon = CurrentWeapon;
            float interval = 1f / Mathf.Max(0.5f, weapon.FireRate * _player.Modifiers.FireRateMultiplier);
            if (Time.time < _nextServerFireTime || !TryValidateMuzzle(origin, out origin))
            {
                RejectedShots++;
                if (Breachline.Vext.VextBridge.Config.IsBot) Debug.Log($"[Weapon] Shot refused for {_player.PlayerName.Value} (total {RejectedShots}, pellets fired {PelletsFired})");
                return;
            }
            _nextServerFireTime = Time.time + interval * ServerFireIntervalTolerance;
            if (Ammo.Value > 0) Ammo.Value--;

            Vector2 baseDir = direction.normalized;
            int dmg = Mathf.RoundToInt(weapon.DamagePerPellet * _player.Modifiers.DamageMultiplier);
            int bounces = 0; // pas de rebond : une balle s'arrête au premier mur

            // Recul : chaque tir ouvre la dispersion, qui se referme en ~0,4 s
            _bloom = Mathf.Max(0f, _bloom - (Time.time - _lastShotTime) * 14f);
            _lastShotTime = Time.time;
            float bloomNow = _bloom;
            _bloom = Mathf.Min(8f, _bloom + weapon.Recoil);
            // Tir à la tête : seulement immobile (discipline)
            float critChance = movementFactor < 0.15f ? weapon.CritChance : 0f;
            float rewind = IsOwner ? 0f : LagCompensation.RewindFor(NetworkManager.NetworkConfig.NetworkTransport.GetCurrentRtt(OwnerClientId));
            for (int i = 0; i < weapon.Pellets; i++)
            {
                float totalSpread = SpreadFor(weapon, movementFactor) + bloomNow;
                float spread = totalSpread > 0f ? Random.Range(-totalSpread * 0.5f, totalSpread * 0.5f) : 0f;
                PelletsFired++;
                Vector2 pelletDir = Quaternion.Euler(0f, 0f, spread) * baseDir;

                var netObj = _sharedPool != null
                    ? _sharedPool.GetFromPool(origin, Quaternion.identity)
                    : Instantiate(projectilePrefab, origin, Quaternion.identity).NetworkObject;
                netObj.Spawn(true);
                var proj = netObj.GetComponent<NetworkProjectile2D>();
                proj.InitializeServer(pelletDir, dmg, _player.TeamId.Value, bounces, weapon.ProjectileSpeed, NetworkObjectId);
                proj.SetRewind(rewind);
                bool crit = critChance > 0f && Random.value < critChance;
                if (crit) CritShots++;
                proj.SetHitModel(crit, weapon.CritMult, weapon.FalloffStart, weapon.FalloffEnd, weapon.FalloffMin, weapon.Range);
            }

            MuzzleFlashClientRpc(origin, baseDir, weapon.Silenced);
            // A dedicated server does not run the call above: without this, its own bots are deaf to shots
            if (!IsClient) EmitShotNoise(origin, weapon.Silenced);
        }

        /// <summary>
        /// Server check of a client-reported muzzle: it must sit close to the shooter's server position
        /// with no wall in between, so a modified client cannot spawn bullets next to a target or behind
        /// cover. Returns the position to fire from.
        /// </summary>
        private bool TryValidateMuzzle(Vector2 reported, out Vector2 muzzle)
        {
            Vector2 body = transform.position;
            muzzle = reported;
            if (float.IsNaN(reported.x) || float.IsNaN(reported.y) || float.IsInfinity(reported.x) || float.IsInfinity(reported.y)) return false;
            if ((reported - body).sqrMagnitude > MaxMuzzleOffset * MaxMuzzleOffset) return false;
            return Physics2D.Linecast(body, reported, _player.ObstacleMaskValue).collider == null;
        }

        /// <summary>
        /// Client-reported movement, limited to its valid range. NaN counts as the worst case: it passes
        /// through Mathf.Clamp and would otherwise remove all spread.
        /// </summary>
        public static float SanitizeMovementFactor(float reported) => float.IsNaN(reported) ? 1.4f : Mathf.Clamp(reported, 0f, 1.4f);

        /// <summary>Dispersion totale (degrés) : précise à l'arrêt, imprécise en mouvement — on s'arrête pour tirer.</summary>
        public static float SpreadFor(WeaponStats weapon, float movementFactor)
        {
            // En mouvement on tire de travers (sniper en course : ~30°) ; à l'arrêt, seule la dispersion de base compte
            float movePenalty = (weapon.Pellets > 1 ? weapon.SpreadDegrees * 0.45f : 10f) * (weapon.MovePenaltyMult > 0f ? weapon.MovePenaltyMult : 1f);
            float f = Mathf.Clamp(movementFactor, 0f, 1.4f);
            // Marcher pénalise moins que courir, mais reste nettement moins précis qu'à l'arrêt
            return weapon.SpreadDegrees + movePenalty * (f <= 0.05f ? 0f : 0.25f + 0.75f * f);
        }

        /// <summary>Dispersion actuelle du joueur local (pour le viseur).</summary>
        public float CurrentSpread => SpreadFor(CurrentWeapon, _player != null ? _player.MovementFactor : 0f) + Mathf.Max(0f, _bloom - (Time.time - _lastShotTime) * 14f);

        /// <summary>Statistiques serveur pour l'auto-test (plombs tirés).</summary>
        public static int PelletsFired;

        /// <summary>Silencieux : le tir s'entend comme un bruit de pas (portée bien plus courte).</summary>
        private void EmitShotNoise(Vector2 origin, bool silenced) =>
            NoiseSystem.Emit(origin, _player.TeamId.Value, silenced ? NoiseKind.Footstep : NoiseKind.Shot);

        [ClientRpc]
        private void MuzzleFlashClientRpc(Vector2 origin, Vector2 direction, bool silenced)
        {
            BulletImpactVFX.SpawnMuzzleFlash(origin, direction);
            EmitShotNoise(origin, silenced);
            Breachline.Audio.Sfx.PlayAt(CurrentWeapon.Pellets > 1 ? Breachline.Audio.SfxId.ShotHeavy : Breachline.Audio.SfxId.Shot, origin);
            if (_player != null && _player == Breachline.Player.NetworkPlayerController2D.Local)
            {
                float shake = CurrentWeapon.Category == WeaponCategory.Pompe || CurrentWeapon.Category == WeaponCategory.Precision
                    ? 0.10f
                    : CurrentWeapon.Category == WeaponCategory.Fusil ? 0.055f : 0.03f;
                Breachline.UI.CameraFollow2D.Shake(shake);
            }
        }
    }
}
