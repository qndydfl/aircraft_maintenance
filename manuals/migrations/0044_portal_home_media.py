import django.core.validators
import django.db.models.deletion
from django.db import migrations, models

import manuals.models


class Migration(migrations.Migration):
    dependencies = [("manuals", "0043_portalhomesettings_briefing_slide_interval")]

    operations = [
        migrations.RenameModel("PortalHomeBriefingImage", "PortalHomeSlideImage"),
        migrations.RenameField("portalhomesettings", "briefing_title", "legacy_media_title"),
        migrations.RenameField("portalhomesettings", "briefing_description", "legacy_media_description"),
        migrations.RenameField("portalhomesettings", "briefing_image", "media_image"),
        migrations.RenameField("portalhomesettings", "briefing_video", "media_video"),
        migrations.RenameField("portalhomesettings", "briefing_video_layout", "media_video_layout"),
        migrations.RenameField("portalhomesettings", "briefing_slide_interval", "media_slide_interval"),
        migrations.RenameField("portalhomesettings", "briefing_published", "media_enabled"),
        migrations.AlterModelOptions("portalhomesettings", {
            "verbose_name": "Portal Home Media",
            "verbose_name_plural": "Portal Home Media",
        }),
        migrations.AlterModelOptions("portalhomeslideimage", {
            "ordering": ("position", "pk"),
            "verbose_name": "슬라이드 이미지",
            "verbose_name_plural": "슬라이드 이미지 관리",
        }),
        migrations.AlterField("portalhomesettings", "legacy_media_title", models.CharField(
            blank=True, editable=False, max_length=120,
        )),
        migrations.AlterField("portalhomesettings", "legacy_media_description", models.TextField(
            blank=True, editable=False, max_length=400,
        )),
        migrations.AlterField("portalhomesettings", "media_image", models.ImageField(
            blank=True,
            help_text="JPG, PNG, WebP. 영상이 있으면 썸네일로, 없으면 첫 슬라이드로 사용합니다.",
            upload_to="portal_home/media/",
            validators=[django.core.validators.FileExtensionValidator(["jpg", "jpeg", "png", "webp"])],
            verbose_name="대표 이미지",
        )),
        migrations.AlterField("portalhomesettings", "media_video", models.FileField(
            blank=True,
            help_text="100MB 이하 MP4. 휴대폰 재생 호환성을 위해 H.264/AAC로 저장하는 것을 권장합니다.",
            upload_to="portal_home/media/",
            validators=[
                django.core.validators.FileExtensionValidator(["mp4"]),
                manuals.models.validate_home_media_video_size,
            ],
            verbose_name="동영상",
        )),
        migrations.AlterField("portalhomesettings", "media_enabled", models.BooleanField(
            default=True, verbose_name="홈에 표시",
        )),
        migrations.AlterField("portalhomeslideimage", "home_settings", models.ForeignKey(
            on_delete=django.db.models.deletion.CASCADE,
            related_name="media_slides",
            to="manuals.portalhomesettings",
        )),
        migrations.AlterField("portalhomeslideimage", "image", models.ImageField(
            upload_to="portal_home/media/slides/",
            validators=[django.core.validators.FileExtensionValidator(["jpg", "jpeg", "png", "webp"])],
            verbose_name="이미지",
        )),
    ]
