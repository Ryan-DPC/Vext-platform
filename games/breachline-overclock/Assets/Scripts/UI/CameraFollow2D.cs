using Breachline.Player;
using Unity.Netcode;
using UnityEngine;

namespace Breachline.UI
{
    /// <summary>
    /// Smoothly follows the local owned player across the larger 54x34 tactical map,
    /// clamped within map boundaries.
    /// </summary>
    [RequireComponent(typeof(Camera))]
    public class CameraFollow2D : MonoBehaviour
    {
        [SerializeField] private float smoothSpeed = 10f;
        [SerializeField] private Vector2 minBounds = new Vector2(-17f, -9f);
        [SerializeField] private Vector2 maxBounds = new Vector2(17f, 9f);

        private Transform _target;

        private void LateUpdate()
        {
            if (_target == null)
            {
                var nm = NetworkManager.Singleton;
                if (nm != null && nm.LocalClient != null && nm.LocalClient.PlayerObject != null)
                {
                    _target = nm.LocalClient.PlayerObject.transform;
                }
            }

            if (_target == null) return;

            float targetX = Mathf.Clamp(_target.position.x, minBounds.x, maxBounds.x);
            float targetY = Mathf.Clamp(_target.position.y, minBounds.y, maxBounds.y);
            Vector3 desired = new Vector3(targetX, targetY, transform.position.z);

            transform.position = Vector3.Lerp(transform.position, desired, Time.deltaTime * smoothSpeed);
        }
    }
}
