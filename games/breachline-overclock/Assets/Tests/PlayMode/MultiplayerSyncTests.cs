using System.Collections;
using Breachline.Combat;
using Breachline.Player;
using NUnit.Framework;
using Unity.Netcode;
using Unity.Netcode.Transports.UTP;
using UnityEngine;
using UnityEngine.TestTools;

namespace Breachline.PlayModeTests
{
    public class MultiplayerSyncTests
    {
        private GameObject _nmGo;
        private GameObject _playerGo;

        [UnityTearDown]
        public IEnumerator TearDown()
        {
            if (NetworkManager.Singleton != null && NetworkManager.Singleton.IsListening)
            {
                NetworkManager.Singleton.Shutdown();
            }
            if (_playerGo != null) Object.Destroy(_playerGo);
            if (_nmGo != null) Object.Destroy(_nmGo);
            yield return null;
        }

        [UnityTest]
        public IEnumerator Host_SpawnsPlayer_SyncsWeaponSkinAndDamageLifecycle()
        {
            _nmGo = new GameObject("TestNetworkManager");
            var nm = _nmGo.AddComponent<NetworkManager>();
            var transport = _nmGo.AddComponent<UnityTransport>();
            transport.SetConnectionData("127.0.0.1", 7799);
            nm.NetworkConfig = new NetworkConfig { NetworkTransport = transport };

            Assert.IsTrue(nm.StartHost(), "NetworkManager.StartHost should succeed in PlayMode.");
            yield return null;

            _playerGo = new GameObject("TestPlayer");
            _playerGo.AddComponent<SpriteRenderer>();
            _playerGo.AddComponent<Rigidbody2D>();
            _playerGo.AddComponent<CircleCollider2D>();
            var netObj = _playerGo.AddComponent<NetworkObject>();
            var ctrl = _playerGo.AddComponent<NetworkPlayerController2D>();
            var weapon = _playerGo.AddComponent<NetworkWeapon2D>();

            netObj.SpawnAsPlayerObject(nm.LocalClientId);
            yield return null;

            Assert.IsTrue(netObj.IsSpawned);
            Assert.IsTrue(ctrl.IsAlive.Value);
            Assert.AreEqual(100, ctrl.Health.Value);

            ctrl.SelectSkinServerRpc(2);
            weapon.RequestSwitch(1);
            yield return null;

            Assert.AreEqual(2, ctrl.SkinIndex.Value);
            // Sans arme principale achetée, on tient le pistolet gratuit
            Assert.AreEqual(WeaponCatalog.SidearmIndex, weapon.WeaponIndex.Value);

            ctrl.TakeDamageServer(100);
            yield return null;

            Assert.AreEqual(0, ctrl.Health.Value);
            Assert.IsFalse(ctrl.IsAlive.Value);

            ctrl.ResetForRoundServer(new Vector2(-5f, 2f));
            yield return null;

            Assert.AreEqual(ctrl.MaxHealth, ctrl.Health.Value);
            Assert.IsTrue(ctrl.IsAlive.Value);
        }
    }
}
