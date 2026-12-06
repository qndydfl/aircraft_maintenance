import django.core.validators
from django.db import migrations, models

import manuals.models


class Migration(migrations.Migration):
    dependencies = [("manuals", "0038_portalhomesettings_primary_tools_image")]

    operations = [
        migrations.AddField(
            model_name="portalhomesettings",
            name="briefing_title",
            field=models.CharField(blank=True, max_length=120, verbose_name="브리핑 제목"),
        ),
        migrations.AddField(
            model_name="portalhomesettings",
            name="briefing_description",
            field=models.TextField(blank=True, max_length=400, verbose_name="짧은 설명"),
        ),
        migrations.AddField(
            model_name="portalhomesettings",
            name="briefing_image",
            field=models.ImageField(
                blank=True,
                help_text="JPG, PNG, WebP. 영상과 함께 등록하면 재생 전 대표 이미지로 사용합니다.",
                upload_to="portal_home/briefing/",
                validators=[django.core.validators.FileExtensionValidator(["jpg", "jpeg", "png", "webp"])],
                verbose_name="브리핑 이미지",
            ),
        ),
        migrations.AddField(
            model_name="portalhomesettings",
            name="briefing_video",
            field=models.FileField(
                blank=True,
                help_text="30MB 이하 MP4. 휴대폰 재생 호환성을 위해 H.264/AAC로 저장하는 것을 권장합니다.",
                upload_to="portal_home/briefing/",
                validators=[
                    django.core.validators.FileExtensionValidator(["mp4"]),
                    manuals.models.validate_briefing_video_size,
                ],
                verbose_name="브리핑 영상",
            ),
        ),
        migrations.AddField(
            model_name="portalhomesettings",
            name="briefing_published",
            field=models.BooleanField(default=False, verbose_name="홈에 게시"),
        ),
    ]
