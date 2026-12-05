using UnityEngine;

namespace Breachline.Vision
{
    /// <summary>
    /// 2D tactical field-of-view cone blocked by wall colliders.
    /// Zero-allocation per frame: pre-allocates mesh arrays and only rebuilds when transform moves/rotates.
    /// </summary>
    [RequireComponent(typeof(MeshFilter), typeof(MeshRenderer))]
    public class FieldOfView2D : MonoBehaviour
    {
        [Header("Vision Settings")]
        [SerializeField] private float baseFovAngle = 90f;
        [SerializeField] private float viewDistance = 14f;
        [SerializeField] private int rayCount = 60;
        [Tooltip("Rayon de perception autour du joueur (hors cône), bloqué par les murs")]
        [SerializeField] private float proximityRadius = 2.4f;
        [SerializeField] private int backRayCount = 36;
        [SerializeField] private LayerMask obstacleMask;

        private Mesh _mesh;
        private float _bonusAngle;
        private Vector3[] _vertices;
        private int[] _triangles;
        private Vector3 _lastPos;
        private float _lastRotZ;
        private bool _dirty = true;

        public float CurrentFovAngle => Mathf.Clamp(baseFovAngle + _bonusAngle, 15f, 360f);
        public float ViewDistance => viewDistance;
        public float ProximityRadius => proximityRadius;
        public LayerMask ObstacleMask => obstacleMask;

        private void Awake()
        {
            _mesh = new Mesh { name = "FieldOfView2DMesh" };
            _mesh.MarkDynamic();
            GetComponent<MeshFilter>().mesh = _mesh;

            // Contour = cône (rayCount+1 points) + arrière à courte portée (backRayCount+1 points), fermé
            int points = rayCount + 1 + backRayCount + 1;
            _vertices = new Vector3[points + 1];
            _triangles = new int[points * 3];
            for (int k = 1; k <= points; k++)
            {
                int triIdx = (k - 1) * 3;
                _triangles[triIdx] = 0;
                _triangles[triIdx + 1] = k;
                _triangles[triIdx + 2] = k == points ? 1 : k + 1;
            }
        }

        /// <summary>Profil de vision de l'arme en main (portée, ouverture).</summary>
        public void SetProfile(float range, float angle)
        {
            if (Mathf.Approximately(viewDistance, range) && Mathf.Approximately(baseFovAngle, angle)) return;
            viewDistance = range;
            baseFovAngle = angle;
            _dirty = true;
        }

        public void SetBonusAngle(float bonusAngle)
        {
            if (Mathf.Approximately(_bonusAngle, bonusAngle)) return;
            _bonusAngle = bonusAngle;
            _dirty = true;
        }

        private void LateUpdate()
        {
            Vector3 pos = transform.position;
            float rotZ = transform.eulerAngles.z;

            if (_smokeVersion != Breachline.Combat.SmokeField.Version) { _smokeVersion = Breachline.Combat.SmokeField.Version; _dirty = true; }
            if (!_dirty && (pos - _lastPos).sqrMagnitude < 0.0001f && Mathf.Abs(Mathf.DeltaAngle(rotZ, _lastRotZ)) < 0.05f)
            {
                return;
            }

            _lastPos = pos;
            _lastRotZ = rotZ;
            _dirty = false;
            BuildVisionMesh();
        }

        private int _smokeVersion = -1;

        public bool CanSeePoint(Vector2 targetWorldPos)
        {
            Vector2 origin = transform.position;
            Vector2 toTarget = targetWorldPos - origin;
            float dist = toTarget.magnitude;
            if (dist > viewDistance) return false;
            // La fumée coupe la vue (et la perception rapprochée au-delà de ~1 u)
            if (dist > 0.01f && Breachline.Combat.SmokeField.Clip(origin, toTarget / dist, dist) < dist - 0.01f) return false;

            // Perception rapprochée : on « sent » un ennemi tout proche, même derrière soi (pas à travers un mur)
            if (dist <= proximityRadius)
            {
                return Physics2D.Raycast(origin, toTarget.normalized, dist, obstacleMask).collider == null;
            }

            float angleToTarget = Vector2.Angle(transform.up, toTarget.normalized);
            if (angleToTarget > CurrentFovAngle * 0.5f) return false;

            RaycastHit2D hit = Physics2D.Raycast(origin, toTarget.normalized, dist, obstacleMask);
            return hit.collider == null;
        }

        private Vector3 CastPoint(Vector2 origin, float angleDeg, float distance)
        {
            float angleRad = (angleDeg + 90f) * Mathf.Deg2Rad;
            Vector2 dir = new Vector2(Mathf.Cos(angleRad), Mathf.Sin(angleRad));
            distance = Breachline.Combat.SmokeField.Clip(origin, dir, distance);
            RaycastHit2D hit = Physics2D.Raycast(origin, dir, distance, obstacleMask);
            Vector3 worldPoint = hit.collider != null ? (Vector3)hit.point : (Vector3)(origin + dir * distance);
            return transform.InverseTransformPoint(worldPoint);
        }

        private void BuildVisionMesh()
        {
            if (_mesh == null || _vertices == null) return;

            float fov = CurrentFovAngle;
            float startAngle = fov * 0.5f;
            float angleStep = fov / rayCount;
            float backStep = (360f - fov) / backRayCount;
            float backDist = fov >= 359f ? viewDistance : proximityRadius;

            _vertices[0] = Vector3.zero;
            Vector2 origin = transform.position;
            float baseRotation = transform.eulerAngles.z;

            int v = 1;
            for (int i = 0; i <= rayCount; i++)
                _vertices[v++] = CastPoint(origin, baseRotation + startAngle - angleStep * i, viewDistance);
            for (int j = 0; j <= backRayCount; j++)
                _vertices[v++] = CastPoint(origin, baseRotation - startAngle - backStep * j, backDist);

            _mesh.Clear();
            _mesh.vertices = _vertices;
            _mesh.triangles = _triangles;
            _mesh.RecalculateBounds();
        }
    }
}
