import django.core.validators
import django.db.models.deletion
from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("manuals", "0041_portalhomesettings_admin_label")]

    operations = [
        migrations.AlterField(
            model_name="portalhomesettings",
            name="briefing_image",
            field=models.ImageField(
                blank=True,
                help_text="JPG, PNG, WebP. 영상이 있으면 썸네일로, 없으면 첫 슬라이드로 사용합니다.",
                upload_to="portal_home/briefing/",
                validators=[django.core.validators.FileExtensionValidator(["jpg", "jpeg", "png", "webp"])],
                verbose_name="브리핑 이미지",
            ),
        ),
        migrations.CreateModel(
            name="PortalHomeBriefingImage",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("image", models.ImageField(
                    upload_to="portal_home/briefing/slides/",
                    validators=[django.core.validators.FileExtensionValidator(["jpg", "jpeg", "png", "webp"])],
                    verbose_name="이미지",
                )),
                ("alt_text", models.CharField(blank=True, max_length=150, verbose_name="이미지 설명")),
                ("position", models.PositiveIntegerField(default=0, verbose_name="표시 순서")),
                ("home_settings", models.ForeignKey(
                    on_delete=django.db.models.deletion.CASCADE,
                    related_name="briefing_slides",
                    to="manuals.portalhomesettings",
                )),
            ],
            options={
                "verbose_name": "브리핑 슬라이드 이미지",
                "verbose_name_plural": "브리핑 슬라이드 이미지 관리",
                "ordering": ("position", "pk"),
            },
        ),
    ]
