from rest_framework import serializers
from django.contrib.auth import get_user_model
from exam_proctor_backend.apps.exams.models import Exam, ExamEnrollment

User = get_user_model()

class UserSerializer(serializers.ModelSerializer):
    class Meta:
        model = User
        fields = ['id', 'username', 'email', 'first_name', 'last_name', 'role', 'phone', 'profile_picture', 'institution', 'department']
        read_only_fields = ['id']

class UserRegistrationSerializer(serializers.ModelSerializer):
    password = serializers.CharField(write_only=True, min_length=8)
    password_confirm = serializers.CharField(write_only=True, min_length=8)
    department = serializers.CharField(required=False, allow_blank=True)
    institution = serializers.CharField(required=False, allow_blank=True)

    class Meta:
        model = User
        fields = ['username', 'email', 'first_name', 'last_name', 'password', 'password_confirm', 'role', 'institution', 'department']

    def validate(self, data):
        if data['password'] != data['password_confirm']:
            raise serializers.ValidationError({'password': 'Passwords do not match.'})
        return data

    def create(self, validated_data):
        validated_data.pop('password_confirm')
        # Extract extra fields that create_user doesn't handle
        department = validated_data.pop('department', None)
        institution = validated_data.pop('institution', None)
        first_name = validated_data.pop('first_name', '')
        last_name = validated_data.pop('last_name', '')

        request = self.context.get('request')
        is_privileged_creator = bool(
            request
            and request.user
            and request.user.is_authenticated
            and (
                getattr(request.user, 'role', None) in ('instructor', 'faculty', 'admin')
                or request.user.is_staff
                or request.user.is_superuser
            )
        )
        if not is_privileged_creator:
            validated_data['role'] = 'student'
        
        # Create user with core fields
        user = User.objects.create_user(**validated_data)
        
        # Set additional fields
        user.department = department
        user.institution = institution
        user.first_name = first_name
        user.last_name = last_name
        user.save()
        
        return user

class UserProfileSerializer(serializers.ModelSerializer):
    face_enrolled = serializers.SerializerMethodField()
    face_reference_url = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = [
            'id', 'username', 'email', 'first_name', 'last_name', 'role',
            'phone', 'profile_picture', 'date_of_birth', 'institution',
            'is_verified', 'face_enrolled', 'face_reference_url',
        ]
        read_only_fields = ['id', 'role', 'is_verified', 'face_enrolled', 'face_reference_url']

    def _get_face_identity(self, obj):
        if not hasattr(obj, '_cached_face_identity'):
            try:
                from exam_proctor_backend.apps.proctoring.models import StudentFaceIdentity
                obj._cached_face_identity = StudentFaceIdentity.objects.filter(student=obj).first()
            except Exception:
                obj._cached_face_identity = None
        return obj._cached_face_identity

    def get_face_enrolled(self, obj):
        ident = self._get_face_identity(obj)
        return bool(ident and ident.encrypted_descriptor)

    def get_face_reference_url(self, obj):
        ident = self._get_face_identity(obj)
        if ident and ident.reference_image and ident.reference_image.name:
            ts = int(ident.updated_at.timestamp()) if ident.updated_at else 0
            return f"/api/proctoring/student-reference/{obj.id}/?v={ts}"
        return None
