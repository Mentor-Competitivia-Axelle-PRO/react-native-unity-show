using UnityEngine;

// Attach this component to a GameObject named Bridge in the exported Main scene.
// Assign the avatar face mesh and its mouth-open blend shape in the Inspector.
public sealed class AvatarBridge : MonoBehaviour
{
    [System.Serializable]
    private sealed class Message
    {
        public string type;
        public string value;
    }

    [SerializeField] private Animator animator;
    [SerializeField] private SkinnedMeshRenderer face;
    [SerializeField] private string mouthOpenBlendShape = "MouthOpen";
    [SerializeField] private float mouthSpeed = 14f;

    private int mouthIndex = -1;
    private bool speaking;

    private void Awake()
    {
        gameObject.name = "Bridge";
        if (face != null && face.sharedMesh != null)
            mouthIndex = face.sharedMesh.GetBlendShapeIndex(mouthOpenBlendShape);
    }

    private void Start()
    {
#if UNITY_ANDROID && !UNITY_EDITOR
        using (var bridge = new AndroidJavaClass("com.reactnativeunityshow.UnityShowEventBus"))
            bridge.CallStatic("emitMessage", "avatar.ready", "{}");
#endif
    }

    public void ReceiveMessage(string json)
    {
        if (string.IsNullOrEmpty(json)) return;
        Message message;
        try { message = JsonUtility.FromJson<Message>(json); }
        catch { return; }
        if (message == null || message.type != "state") return;

        speaking = message.value == "speaking";
        if (animator != null)
        {
            animator.SetBool("IsSpeaking", speaking);
            animator.SetBool("IsListening", message.value == "listening");
        }
    }

    private void Update()
    {
        if (face == null || mouthIndex < 0) return;
        float target = speaking ? (0.35f + 0.65f * Mathf.Abs(Mathf.Sin(Time.time * mouthSpeed))) * 100f : 0f;
        float current = face.GetBlendShapeWeight(mouthIndex);
        face.SetBlendShapeWeight(mouthIndex, Mathf.MoveTowards(current, target, Time.deltaTime * 450f));
    }
}
