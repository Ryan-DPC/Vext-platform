using Unity.Netcode;
using UnityEngine;

namespace Breachline.UI
{
    /// <summary>
    /// Suit le joueur local sur la carte 54x34. Les limites dépendent de la taille de la vue :
    /// la caméra ne montre jamais (beaucoup) plus loin que les murs extérieurs. Petit tremblement à l'impact.
    /// </summary>
    [RequireComponent(typeof(Camera))]
    public class CameraFollow2D : MonoBehaviour
    {
        [SerializeField] private float smoothSpeed = 10f;
        [Tooltip("Demi-dimensions de l'arène (murs extérieurs compris)")]
        [SerializeField] private Vector2 arenaHalfExtents = new Vector2(27.5f, 17.5f);
        [Tooltip("Marge visible au-delà des murs")]
        [SerializeField] private float edgeMargin = 1.2f;
        [SerializeField] private float baseOrthoSize = 9.5f;
        [Tooltip("Demi-largeur de vue minimale (le cône de vision porte à 14 u)")]
        [SerializeField] private float minHalfWidth = 10f;

        private static float _shake;
        private Transform _target;
        private Camera _cam;
        private Vector3 _basePos;

        /// <summary>Fait trembler la caméra (amplitude en unités, s'amortit seule).</summary>
        public static void Shake(float amount) => _shake = Mathf.Min(0.5f, Mathf.Max(_shake, amount));

        private void Awake()
        {
            _cam = GetComponent<Camera>();
            _basePos = transform.position;
        }

        private void LateUpdate()
        {
            if (_target == null)
            {
                var nm = NetworkManager.Singleton;
                if (nm != null && nm.LocalClient != null && nm.LocalClient.PlayerObject != null)
                {
                    _target = nm.LocalClient.PlayerObject.transform;
                    _basePos = new Vector3(_target.position.x, _target.position.y, transform.position.z);
                }
            }

            if (_target == null) return;

            // Fenêtre étroite (écran vertical) : on agrandit la vue pour garder au moins ~10 u de chaque côté
            // La vue suit la portée de l'arme en main (précision = plus loin, pompe = plus près)
            // Mort : on suit le coéquipier observé (sa portée de vue)
            var viewer = Breachline.Player.NetworkPlayerController2D.Viewer;
            if (viewer != null) _target = viewer.transform;
            float reach = viewer != null ? viewer.WeaponViewDistance : 14f;
            float wantHalfW = Mathf.Clamp(reach * 0.78f, minHalfWidth, 19f);
            float wantSize = Mathf.Max(baseOrthoSize * Mathf.Clamp(reach / 14f, 0.9f, 1.25f), wantHalfW / Mathf.Max(0.1f, _cam.aspect));
            _cam.orthographicSize = Mathf.Lerp(_cam.orthographicSize, wantSize, 1f - Mathf.Exp(-3f * Time.deltaTime));

            float halfH = _cam.orthographicSize;
            float halfW = halfH * _cam.aspect;
            Vector2 he = Breachline.Game.ArenaLayout.HalfExtents ?? arenaHalfExtents;
            float maxX = Mathf.Max(0f, he.x + edgeMargin - halfW);
            float maxY = Mathf.Max(0f, he.y + edgeMargin - halfH);
            float targetX = Mathf.Clamp(_target.position.x, -maxX, maxX);
            float targetY = Mathf.Clamp(_target.position.y, -maxY, maxY);
            Vector3 desired = new Vector3(targetX, targetY, transform.position.z);

            _basePos = Vector3.Lerp(_basePos, desired, Time.deltaTime * smoothSpeed);
            Vector3 offset = Vector3.zero;
            if (_shake > 0.001f)
            {
                offset = (Vector3)(Random.insideUnitCircle * _shake);
                _shake = Mathf.MoveTowards(_shake, 0f, Time.deltaTime * 2.5f);
            }
            transform.position = _basePos + offset;
        }
    }
}
