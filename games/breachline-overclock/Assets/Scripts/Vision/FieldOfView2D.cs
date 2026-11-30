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

        private void Awake()
        {
            _mesh = new Mesh { name = "FieldOfView2DMesh" };
            _mesh.MarkDynamic();
            GetComponent<MeshFilter>().mesh = _mesh;

            _vertices = new Vector3[rayCount + 2];
            _triangles = new int[rayCount * 3];
            for (int i = 1; i <= rayCount; i++)
            {
                int triIdx = (i - 1) * 3;
                _triangles[triIdx] = 0;
                _triangles[triIdx + 1] = i;
                _triangles[triIdx + 2] = i + 1;
            }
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

            if (!_dirty && (pos - _lastPos).sqrMagnitude < 0.0001f && Mathf.Abs(Mathf.DeltaAngle(rotZ, _lastRotZ)) < 0.05f)
            {
                return;
            }

            _lastPos = pos;
            _lastRotZ = rotZ;
            _dirty = false;
            BuildVisionMesh();
        }

        public bool CanSeePoint(Vector2 targetWorldPos)
        {
            Vector2 origin = transform.position;
            Vector2 toTarget = targetWorldPos - origin;
            float dist = toTarget.magnitude;
            if (dist > viewDistance) return false;

            float angleToTarget = Vector2.Angle(transform.up, toTarget.normalized);
            if (angleToTarget > CurrentFovAngle * 0.5f) return false;

            RaycastHit2D hit = Physics2D.Raycast(origin, toTarget.normalized, dist, obstacleMask);
            return hit.collider == null;
        }

        private void BuildVisionMesh()
        {
            if (_mesh == null || _vertices == null) return;

            float fov = CurrentFovAngle;
            float startAngle = fov * 0.5f;
            float angleStep = fov / rayCount;

            _vertices[0] = Vector3.zero;
            Vector2 origin = transform.position;
            float baseRotation = transform.eulerAngles.z;

            for (int i = 0; i <= rayCount; i++)
            {
                float angleDeg = baseRotation + startAngle - angleStep * i + 90f;
                float angleRad = angleDeg * Mathf.Deg2Rad;
                Vector2 dir = new Vector2(Mathf.Cos(angleRad), Mathf.Sin(angleRad));

                RaycastHit2D hit = Physics2D.Raycast(origin, dir, viewDistance, obstacleMask);
                Vector3 worldPoint = hit.collider != null
                    ? (Vector3)hit.point
                    : (Vector3)(origin + dir * viewDistance);

                _vertices[i + 1] = transform.InverseTransformPoint(worldPoint);
            }

            _mesh.Clear();
            _mesh.vertices = _vertices;
            _mesh.triangles = _triangles;
            _mesh.RecalculateBounds();
        }
    }
}
