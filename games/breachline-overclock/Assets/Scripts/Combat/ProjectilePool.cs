using System.Collections.Generic;
using Unity.Netcode;
using UnityEngine;

namespace Breachline.Combat
{
    /// <summary>
    /// Netcode-compatible object pool for projectiles to avoid Instantiate/Destroy GC spikes
    /// with high fire-rate SMGs and multi-pellet shotguns.
    /// </summary>
    public class ProjectilePool : MonoBehaviour, INetworkPrefabInstanceHandler
    {
        [SerializeField] private GameObject prefab;
        [SerializeField] private int prewarmCount = 32;

        private readonly Queue<NetworkObject> _pool = new Queue<NetworkObject>();
        private bool _registered;

        public void Initialize(GameObject projectilePrefab)
        {
            if (projectilePrefab == null || _registered) return;
            prefab = projectilePrefab;

            for (int i = 0; i < prewarmCount; i++)
            {
                var inst = CreateInstance();
                inst.gameObject.SetActive(false);
                _pool.Enqueue(inst);
            }

            if (NetworkManager.Singleton != null)
            {
                NetworkManager.Singleton.PrefabHandler.AddHandler(prefab, this);
                _registered = true;
            }
        }

        private NetworkObject CreateInstance()
        {
            var go = Instantiate(prefab);
            return go.GetComponent<NetworkObject>();
        }

        public NetworkObject GetFromPool(Vector3 position, Quaternion rotation)
        {
            NetworkObject netObj = _pool.Count > 0 ? _pool.Dequeue() : CreateInstance();
            netObj.transform.SetPositionAndRotation(position, rotation);
            netObj.gameObject.SetActive(true);
            var trail = netObj.GetComponent<TrailRenderer>();
            if (trail != null) trail.Clear();
            return netObj;
        }

        public void ReturnToPool(NetworkObject netObj)
        {
            if (netObj == null) return;
            netObj.gameObject.SetActive(false);
            _pool.Enqueue(netObj);
        }

        NetworkObject INetworkPrefabInstanceHandler.Instantiate(ulong ownerClientId, Vector3 position, Quaternion rotation)
        {
            return GetFromPool(position, rotation);
        }

        void INetworkPrefabInstanceHandler.Destroy(NetworkObject networkObject)
        {
            ReturnToPool(networkObject);
        }

        private void OnDestroy()
        {
            if (_registered && prefab != null && NetworkManager.Singleton != null)
            {
                NetworkManager.Singleton.PrefabHandler.RemoveHandler(prefab);
            }
        }
    }
}
